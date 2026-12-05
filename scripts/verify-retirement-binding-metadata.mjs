// Authenticated GitHub metadata only: not archive contents or release authorization.
const STAGES = [
  'Validate complete runtime retirement audit evidence',
  'Upload runtime retirement audit evidence',
  'Verify uploaded runtime retirement artifact identity and bytes',
  'Upload runtime retirement artifact binding evidence',
];
const REPO = 'GrafTrahula666/pivnik-bonus-app';
const LIMIT = 1024 * 1024;

function requireEvidence(ok, message) {
  if (!ok) throw new Error('Invalid release evidence: GitHub retirement binding ' + message);
}
function timestamp(value) {
  requireEvidence(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value.slice(0, 19)),
  'timestamp missing or invalid');
  return Math.floor(Date.parse(value) / 1000);
}
function positive(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function verifyRetirementBindingMetadata(artifacts, run, job, rulesStepNumber) {
  // Called only after authenticated run/job identity and full listing checks.
  requireEvidence(positive(rulesStepNumber), 'invalid rules step number');
  let previous = 0;
  const steps = STAGES.map(name => {
    const matching = job.steps.filter(step => step?.name === name);
    const step = matching[0];
    requireEvidence(matching.length === 1 && step.status === 'completed' && step.conclusion === 'success' &&
      positive(step.number) && step.number > previous && step.number < rulesStepNumber,
    'mandatory stage missing, unsuccessful or out of order: ' + name);
    previous = step.number;
    return step;
  });
  const jobStart = timestamp(job.started_at), jobEnd = timestamp(job.completed_at);
  let previousEnd = jobStart;
  for (const step of steps) {
    const start = timestamp(step.started_at), end = timestamp(step.completed_at);
    requireEvidence(previousEnd <= start && start <= end && end <= jobEnd,
      'mandatory stage chronology mismatch');
    previousEnd = end;
  }
  const suffix = run.id + '-' + run.run_attempt;
  for (const [prefix, upload] of [['runtime-retirement-audit-', steps[1]], ['runtime-retirement-binding-', steps[3]]]) {
    const matches = artifacts.filter(item => item?.name === prefix + suffix);
    const item = matches[0];
    requireEvidence(matches.length === 1 && positive(item.id) &&
      artifacts.filter(candidate => candidate?.id === item.id).length === 1 &&
      item.expired === false && positive(item.size_in_bytes) && item.size_in_bytes <= LIMIT &&
      /^sha256:[0-9a-f]{64}$/.test(item.digest || '') &&
      item.archive_download_url === 'https://api.github.com/repos/' + REPO + '/actions/artifacts/' + item.id + '/zip' &&
      item.workflow_run?.id === run.id && item.workflow_run?.repository_id === 1304466389 &&
      item.workflow_run?.head_branch === 'main' && item.workflow_run?.head_sha === run.head_sha,
    'artifact missing, ambiguous or identity mismatch: ' + prefix);
    const created = timestamp(item.created_at), updated = timestamp(item.updated_at);
    requireEvidence(timestamp(upload.started_at) <= created && created <= updated && updated <= timestamp(upload.completed_at),
      'artifact outside its upload window: ' + prefix);
  }
}

// The caller must first verify authenticated metadata and the binding ZIP digest.
// This validates the embedded manifest, not the four report payloads themselves.
export function verifyRetirementBindingManifest(manifest, artifacts, run, job) {
  const audit = artifacts.find(item => item.name === 'runtime-retirement-audit-' + run.id + '-' + run.run_attempt);
  const upload = job.steps.find(step => step.name === STAGES[1]);
  const exactKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join('|') === [...keys].sort().join('|');
  const expected = {
    schemaVersion: 1, kind: 'runtime-retirement-artifact-binding', releaseAuthorization: false,
    repository: REPO, repositoryId: 1304466389, event: 'workflow_dispatch', ref: 'refs/heads/main',
    checkoutSha: run.head_sha, headSha: run.head_sha, baseSha: null,
    runId: run.id, runAttempt: run.run_attempt, artifactId: audit.id,
    archiveSha256: audit.digest.slice(7), artifactName: audit.name, archiveSize: audit.size_in_bytes,
  };
  requireEvidence(run.event === 'workflow_dispatch' && run.head_branch === 'main' &&
    exactKeys(manifest, [...Object.keys(expected), 'files', 'jobEvidence']) &&
    Object.entries(expected).every(([key, value]) => manifest[key] === value),
  'manifest identity or archive digest mismatch');
  const names = new Set(['canonical', 'materialized'].flatMap(phase =>
    ['json', 'md'].map(ext => 'runtime-retirement-' + phase + '.' + ext)));
  requireEvidence(Array.isArray(manifest.files) && manifest.files.length === names.size &&
    manifest.files.every(file => exactKeys(file, ['path', 'size', 'sha256']) && names.delete(file.path) &&
      positive(file.size) && file.size <= LIMIT && typeof file.sha256 === 'string' && /^[0-9a-f]{64}$/.test(file.sha256)),
  'manifest report inventory invalid');
  const identity = { jobId: job.id, jobName: job.name, uploadStepNumber: upload.number };
  const times = { jobStartedAt: job.started_at, uploadStartedAt: upload.started_at,
    uploadCompletedAt: upload.completed_at, artifactCreatedAt: audit.created_at, artifactUpdatedAt: audit.updated_at };
  requireEvidence(positive(job.id) && exactKeys(manifest.jobEvidence, [...Object.keys(identity), ...Object.keys(times)]) &&
    Object.entries(identity).every(([key, value]) => manifest.jobEvidence[key] === value) &&
    Object.entries(times).every(([key, value]) => timestamp(manifest.jobEvidence[key]) === timestamp(value)),
  'manifest job evidence mismatch');
}
