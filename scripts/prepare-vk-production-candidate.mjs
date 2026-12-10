import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadVkProductionCandidate } from './download-vk-production-candidate.mjs';
import { verifyVkProductionBundle } from './verify-vk-production-bundle.mjs';

const extractor = fileURLToPath(new URL('./extract-vk-production-candidate.py', import.meta.url));

// Preparation only. No caller, publication credential, deploy command or approval.
// Caller must authenticate all release evidence independently, including the
// manifest digest, and recheck approval/main/attempt immediately before publish.
// workParent must be isolated from concurrent/untrusted writers. Returned files
// remain mutable: a later publisher must verify the exact bytes it sends again.
export async function prepareVkProductionCandidate({
  fetchImpl = fetch, run, job, sha, token, manifestSha256, workParent,
}) {
  if (typeof manifestSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifestSha256)) {
    throw new Error('Invalid trusted manifest digest');
  }
  if (typeof workParent !== 'string' || !isAbsolute(workParent) ||
      !lstatSync(workParent).isDirectory()) {
    throw new Error('Invalid isolated work parent');
  }
  const parent = realpathSync(workParent);
  const release = structuredClone(run);
  const evidence = structuredClone(job);
  const candidate = await downloadVkProductionCandidate({
    fetchImpl, run: release, job: evidence, sha, token,
  });
  const dir = mkdtempSync(join(parent, 'pivnik-vk-candidate-'));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    const zip = join(dir, 'candidate.zip');
    const root = join(dir, 'bundle');
    writeFileSync(zip, candidate.zip, { flag: 'wx', mode: 0o600 });
    const expected = { sha, runId: String(release.id),
      runAttempt: String(release.run_attempt), manifestSha256 };
    const result = spawnSync('python3', ['-I', extractor, zip, root, sha,
      expected.runId, expected.runAttempt, candidate.digest.slice(7),
      manifestSha256, '--emit-manifest'], {
      env: { PATH: process.env.PATH || '/usr/bin:/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000, maxBuffer: 2 * 1024 * 1024,
    });
    if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout)) {
      throw new Error('VK candidate extraction failed');
    }
    const manifestBytes = result.stdout;
    const verified = verifyVkProductionBundle({ root, manifestBytes, expected });
    // The verified bundle is the only payload; do not retain the downloaded ZIP.
    rmSync(zip);
    return { root, manifestBytes, artifactId: candidate.artifactId,
      archiveDigest: candidate.digest, ...verified, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
