import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const MAX_ARCHIVE = 65_536;
const MAX_JSON = 4096;
const ENTRY = Buffer.from('dispatch.json');
const deny = () => { throw new Error('Invalid manual release dispatch artifact bytes.'); };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Deliberately support only a bounded, single-file, non-ZIP64 artifact.
// Never extract paths or use an archive member as executable input.
function dispatchBytes(zip) {
  const u16 = at => zip.readUInt16LE(at);
  const u32 = at => zip.readUInt32LE(at);
  const e = zip.length - 22;
  if (e < 30 || u32(e) !== 0x06054b50 || u16(e+4) || u16(e+6) ||
      u16(e+8) !== 1 || u16(e+10) !== 1 || u16(e+20)) deny();
  const c = u32(e+16);
  if (c < 30 || c + 46 > e || c + u32(e+12) !== e || u32(c) !== 0x02014b50) deny();
  const flags = u16(c+8), method = u16(c+10), crc = u32(c+16);
  const packed = u32(c+20), size = u32(c+24);
  const nameLength = u16(c+28), extra = u16(c+30), comment = u16(c+32);
  const unixType = (u32(c+38) >>> 16) & 0xf000;
  if ((flags & ~0x808) || ![0, 8].includes(method) || !packed || !size || size > MAX_JSON ||
      nameLength !== ENTRY.length || c+46+nameLength+extra+comment !== e || u16(c+34) ||
      u32(c+42) !== 0 || (unixType && unixType !== 0x8000) || (u32(c+38) & 0x10) ||
      !zip.subarray(c+46, c+46+nameLength).equals(ENTRY)) deny();
  if (u32(0) !== 0x04034b50 || u16(6) !== flags || u16(8) !== method ||
      u16(26) !== ENTRY.length || !zip.subarray(30, 30+ENTRY.length).equals(ENTRY)) deny();
  const start = 30 + ENTRY.length + u16(28), end = start + packed;
  if (end > c) deny();
  if (flags & 8) {
    if (![0, crc].includes(u32(14)) || ![0, packed].includes(u32(18)) || ![0, size].includes(u32(22))) deny();
    const descriptor = c-end === 16 && u32(end) === 0x08074b50 ? end+4 : end;
    if (descriptor+12 !== c || u32(descriptor) !== crc || u32(descriptor+4) !== packed || u32(descriptor+8) !== size) deny();
  } else if (end !== c || u32(14) !== crc || u32(18) !== packed || u32(22) !== size) deny();
  const compressed = zip.subarray(start, end);
  let bytes;
  if (method === 0) bytes = compressed;
  else {
    const result = inflateRawSync(compressed, { maxOutputLength: MAX_JSON, info: true });
    if (result.engine.bytesWritten !== packed) deny();
    bytes = result.buffer;
  }
  if (bytes.length !== size || crc32(bytes) !== crc) deny();
  return bytes;
}

export async function verifyDispatchArtifact({ fetch, apiUrl, repository, token, artifact, run, sha }) {
  const limit = artifact.size_in_bytes;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_ARCHIVE) deny();
  const signal = AbortSignal.timeout(15_000);
  const initial = await fetch(`${apiUrl}/repos/${repository}/actions/artifacts/${artifact.id}/zip`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, redirect: 'manual', signal,
  });
  // GitHub returns a short-lived signed download URL. Never forward GH_TOKEN.
  if (initial.status !== 302) deny();
  const location = new URL(initial.headers.get('location') || '');
  if (location.protocol !== 'https:' || location.username || location.password || location.port ||
      !(/^[a-z0-9-]+\.blob\.core\.windows\.net$/.test(location.hostname) ||
        /^[a-z0-9-]+\.actions\.githubusercontent\.com$/.test(location.hostname) ||
        location.hostname === 'objects.githubusercontent.com')) deny();
  const response = await fetch(location.href, { redirect: 'error', signal });
  if (response.status !== 200 || !response.body) deny();
  const reader = response.body.getReader(), chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) deny();
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  const zip = Buffer.concat(chunks, length);
  if (length !== limit || `sha256:${sha256(zip)}` !== artifact.digest) deny();
  // The trusted producer emits this exact versioned JSON (including newline).
  // Byte equality rejects duplicate keys, type substitutions and extra fields.
  const expected = Buffer.from(JSON.stringify({ schemaVersion: 1, repository,
    event: 'workflow_dispatch', runId: run.id, runAttempt: run.run_attempt,
    sha, ref: 'refs/heads/main', releaseSha: sha, releaseConfirm: 'DEPLOY_PIVNIK_PRODUCTION',
  }) + '\n');
  if (!dispatchBytes(zip).equals(expected)) deny();
}
