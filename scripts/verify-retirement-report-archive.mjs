import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const LIMIT = 1024 * 1024;
const NAMES = ['canonical', 'materialized'].flatMap(phase =>
  ['json', 'md'].map(ext => 'runtime-retirement-' + phase + '.' + ext));
function demand(ok, reason) {
  if (!ok) throw new Error('Invalid release evidence: GitHub retirement audit ZIP ' + reason);
}
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// No filesystem extraction, ZIP64, encryption, or arbitrary paths. The caller
// also authenticates the manifest and archive metadata against GitHub's API.
export function verifyRetirementReportArchive(input, manifest) {
  const zip = Buffer.from(input);
  demand(zip.length >= 22 && zip.length <= LIMIT && zip.length === manifest.archiveSize &&
    sha256(zip) === manifest.archiveSha256, 'archive size or SHA-256 mismatch');
  demand(Array.isArray(manifest.files) && manifest.files.length === NAMES.length, 'manifest inventory invalid');
  const reports = new Map(manifest.files.map(file => [file.path, file]));
  demand(reports.size === NAMES.length && NAMES.every(name => reports.has(name)), 'manifest inventory invalid');
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50 && i + 22 + zip.readUInt16LE(i + 20) === zip.length) { end = i; break; }
  }
  demand(end >= 0, 'end record missing');
  const centralStart = zip.readUInt32LE(end + 16);
  demand(zip.readUInt16LE(end + 4) === 0 && zip.readUInt16LE(end + 6) === 0 &&
    zip.readUInt16LE(end + 8) === NAMES.length && zip.readUInt16LE(end + 10) === NAMES.length &&
    centralStart + zip.readUInt32LE(end + 12) === end, 'central directory invalid');
  let cursor = centralStart;
  const entries = [];
  const seen = new Set();
  for (let i = 0; i < NAMES.length; i++) {
    demand(cursor + 46 <= end && zip.readUInt32LE(cursor) === 0x02014b50, 'central entry invalid');
    const flags = zip.readUInt16LE(cursor + 8), method = zip.readUInt16LE(cursor + 10);
    const crc = zip.readUInt32LE(cursor + 16), compressed = zip.readUInt32LE(cursor + 20);
    const size = zip.readUInt32LE(cursor + 24), nameLen = zip.readUInt16LE(cursor + 28);
    const next = cursor + 46 + nameLen + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
    const offset = zip.readUInt32LE(cursor + 42), mode = zip.readUInt32LE(cursor + 38) >>> 16;
    demand(next <= end && zip.readUInt16LE(cursor + 34) === 0, 'central entry bounds invalid');
    const nameBytes = zip.subarray(cursor + 46, cursor + 46 + nameLen);
    const name = nameBytes.toString('utf8');
    demand(reports.has(name) && !seen.has(name) && nameBytes.equals(Buffer.from(name)), 'unexpected or duplicate report');
    seen.add(name);
    demand((flags & ~(0x0008 | 0x0800)) === 0 && (method === 0 || method === 8) &&
      ((mode & 0xf000) === 0 || (mode & 0xf000) === 0x8000) &&
      compressed <= LIMIT && size > 0 && size <= LIMIT, 'unsupported report entry');
    entries.push({ name, nameBytes, flags, method, crc, compressed, size, offset });
    cursor = next;
  }
  demand(cursor === end, 'unexpected central directory bytes');
  entries.sort((a, b) => a.offset - b.offset);
  demand(entries[0].offset === 0, 'unexpected prefix');
  for (const [i, entry] of entries.entries()) {
    const { name, nameBytes, flags, method, crc, compressed, size, offset } = entry;
    const boundary = entries[i + 1]?.offset ?? centralStart;
    demand(offset + 30 <= boundary && boundary <= centralStart && zip.readUInt32LE(offset) === 0x04034b50,
      'local header invalid');
    const nameLen = zip.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLen + zip.readUInt16LE(offset + 28), finish = start + compressed;
    demand(start <= boundary && finish <= boundary && nameLen === nameBytes.length &&
      zip.subarray(offset + 30, offset + 30 + nameLen).equals(nameBytes) &&
      zip.readUInt16LE(offset + 6) === flags && zip.readUInt16LE(offset + 8) === method,
      'local and central headers disagree');
    if (flags & 8) {
      const length = boundary - finish;
      demand(length === 12 || length === 16, 'data descriptor bounds invalid');
      const pos = finish + (length === 16 ? 4 : 0);
      demand((length !== 16 || zip.readUInt32LE(finish) === 0x08074b50) &&
        zip.readUInt32LE(pos) === crc && zip.readUInt32LE(pos + 4) === compressed &&
        zip.readUInt32LE(pos + 8) === size, 'data descriptor mismatch');
    } else {
      demand(finish === boundary && zip.readUInt32LE(offset + 14) === crc &&
        zip.readUInt32LE(offset + 18) === compressed && zip.readUInt32LE(offset + 22) === size,
        'local payload bounds or metadata mismatch');
    }
    let bytes;
    try {
      const payload = zip.subarray(start, finish);
      if (method === 0) bytes = payload;
      else {
        const decoded = inflateRawSync(payload, { maxOutputLength: size, info: true });
        demand(decoded.engine.bytesWritten === compressed, 'trailing deflate bytes');
        bytes = decoded.buffer;
      }
    } catch { demand(false, 'report decompression failed'); }
    demand(bytes.length === size && crc32(bytes) === crc, 'report CRC or size mismatch');
    const report = reports.get(name);
    demand(report.size === bytes.length && report.sha256 === sha256(bytes), 'report manifest SHA-256 or size mismatch: ' + name);
  }
}
