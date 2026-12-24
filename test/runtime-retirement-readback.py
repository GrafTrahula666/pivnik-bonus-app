"""Exercise the actual release-gate readback block with a fake curl; no network."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

WORKFLOW = Path(__file__).resolve().parents[1] / '.github/workflows/release-gate.yml'


def readback_block():
    step = WORKFLOW.read_text(encoding='utf-8').split(
        '      - name: Verify uploaded runtime retirement artifact identity and bytes\n', 1)[1]
    start = step.index('          request=(')
    end = step.index('\n      - name:', start)
    return '\n'.join(line[10:] for line in step[start:end].splitlines()) + '\n'


HARNESS = r'''
set -euo pipefail
api=https://api.github.com/repos/example/example/actions
name=runtime-retirement-audit-123-2
GITHUB_RUN_ID=123
GITHUB_RUN_ATTEMPT=2
AUDIT_ARTIFACT_ID=456
GITHUB_TOKEN=FAKE_SECRET
output="$TMPDIR"
sleep() {
  [[ "$*" == 2 ]] || return 98
  printf 'sleep\n' >> "$TMPDIR/sleeps"
}
python3() {
  if [[ "$#" -ge 2 && "$1" == -B && "$2" == scripts/verify-runtime-retirement-artifact.py ]]; then
    printf 'validate\n' >> "$TMPDIR/validations"
    local n
    n=$(grep -c '^validate$' "$TMPDIR/validations")
    if (( n <= JOB_QUEUED_COUNT )); then return 75; fi
    if (( JOB_FINAL_RC != 0 )); then return "$JOB_FINAL_RC"; fi
    printf 'VALIDATOR_REACHED\n'
    return 0
  fi
  command python3 "$@"
}
curl() {
  local label='' dest='' prev='' args=" $* " arg
  for arg in "$@"; do
    [[ "$prev" != --output ]] || dest="$arg"
    case "$arg" in
      */runs/123/artifacts\?*) label=artifact-list;;
      */artifacts/456/zip) label=artifact-zip;;
      */runs/123/attempts/2/jobs\?*) label=attempt-jobs;;
    esac
    prev="$arg"
  done
  [[ "$1" == -q && "$args" == *' --fail '* && "$args" == *' --proto =https '* && "$args" == *' --proto-redir =https '* && "$args" == *' --max-time 60 '* && "$args" == *' --max-filesize 1048576 '* && "$args" == *' --write-out %{http_code} '* ]] || return 98
  [[ "$args" != *' --location-trusted '* && "$args" == *' Authorization: Bearer FAKE_SECRET '* ]] || return 98
  if [[ "$label" == artifact-zip ]]; then
    [[ "$args" == *' --location --max-redirs 3 '* ]] || return 98
  else
    [[ "$args" == *' --retry 2 --retry-delay 2 '* && "$args" != *' --location '* ]] || return 98
  fi
  printf '%s\n' "$label" >> "$TMPDIR/calls"
  if [[ "$label" == artifact-zip && -e "$dest" ]]; then return 97; fi
  if [[ "$label" == "$FAIL_LABEL" ]]; then
    if [[ "$label" != artifact-zip ]] || (( $(grep -c '^artifact-zip$' "$TMPDIR/calls") <= ZIP_FAIL_COUNT )); then
      if [[ "$label" == artifact-zip ]]; then printf 'partial' > "$dest"; fi
      echo 'FAKE_SECRET https://signed.example/private?signature=FAKE_SIGNATURE' >&2
      printf '%s' "$FAIL_CODE"
      return "$FAIL_RC"
    fi
  fi
  if [[ "$label" == artifact-list ]]; then
    case "$LISTING_MODE" in
      empty_then_one)
        if [[ $(grep -c '^artifact-list$' "$TMPDIR/calls") == 1 ]]; then
          printf '{"total_count":0,"artifacts":[]}' > "$dest"
        else
          printf '{"total_count":1,"artifacts":[{"id":456}]}' > "$dest"
        fi;;
      empty) printf '{"total_count":0,"artifacts":[]}' > "$dest";;
      duplicate) printf '{"total_count":2,"artifacts":[{},{}]}' > "$dest";;
      inconsistent) printf '{"total_count":0,"artifacts":[{}]}' > "$dest";;
      malformed) printf 'FAKE_SECRET malformed JSON' > "$dest";;
      boolean) printf '{"total_count":true,"artifacts":[{}]}' > "$dest";;
      wrong_type) printf '{"total_count":0,"artifacts":{}}' > "$dest";;
      one_missing) printf '{"total_count":1,"artifacts":[]}' > "$dest";;
      *) printf '{"total_count":1,"artifacts":[{"id":456}]}' > "$dest";;
    esac
  else
    printf 'fixture' > "$dest"
  fi
  printf 200
}
'''


class Readback(unittest.TestCase):
    def run_case(self, label='', code='200', rc=0, expected=0, listing_mode='one', polls=1, listing_failure=False, zip_attempts=1, zip_fail_count=3, job_attempts=1, job_queued_count=0, job_final_rc=0):
        with tempfile.TemporaryDirectory() as d:
            script = HARNESS + readback_block()
            p = subprocess.run(['bash', '-c', script],
                               env={**os.environ, 'TMPDIR': d, 'FAIL_LABEL': label,
                                    'FAIL_CODE': code, 'FAIL_RC': str(rc), 'LISTING_MODE': listing_mode,
                                    'ZIP_FAIL_COUNT': str(zip_fail_count), 'JOB_QUEUED_COUNT': str(job_queued_count),
                                    'JOB_FINAL_RC': str(job_final_rc)},
                               capture_output=True, text=True, timeout=10)
            log = p.stdout + p.stderr
            self.assertEqual(p.returncode, expected, log)
            for secret in ('FAKE_SECRET', 'FAKE_SIGNATURE', 'https://'):
                self.assertNotIn(secret, log)
            calls = Path(d, 'calls').read_text().splitlines()
            all_calls = ['artifact-list'] * polls + ['artifact-zip'] * zip_attempts + ['attempt-jobs'] * job_attempts
            expected_calls = ['artifact-list'] * polls if listing_failure else (
                all_calls[:-1] if label == 'artifact-zip' and expected else (
                    all_calls[:all_calls.index(label) + 1] if label and expected else all_calls))
            self.assertEqual(calls, expected_calls)
            sleeps = Path(d, 'sleeps')
            self.assertEqual(len(sleeps.read_text().splitlines()) if sleeps.exists() else 0, polls - 1 + zip_attempts - 1 + job_attempts - 1)
            if listing_failure:
                self.assertNotIn('VALIDATOR_REACHED', log)
                self.assertIn('artifact listing not uniquely available', log)
            elif label and expected:
                self.assertNotIn('VALIDATOR_REACHED', log)
                status = code if len(code) == 3 and code.isascii() and code.isdigit() else 'unknown'
                self.assertIn(f'endpoint={label} http={status} curl_exit={rc}', log)
            elif expected:
                self.assertNotIn('VALIDATOR_REACHED', log)
                if job_queued_count >= 5:
                    self.assertIn('exact release job still queued', log)
            else:
                self.assertIn('VALIDATOR_REACHED', log)
                for name in all_calls:
                    self.assertIn(f'endpoint={name} http=200', log)

    def test_success(self): self.run_case()
    def test_queued_job_recovers(self): self.run_case(job_attempts=2, job_queued_count=1)
    def test_queued_job_recovers_last_poll(self): self.run_case(job_attempts=5, job_queued_count=4)
    def test_queued_job_exhausted(self): self.run_case(expected=1, job_attempts=5, job_queued_count=5)
    def test_invalid_job_no_retry(self): self.run_case(expected=1, job_final_rc=1)
    def test_invalid_job_after_queue(self): self.run_case(expected=1, job_attempts=2, job_queued_count=1, job_final_rc=1)
    def test_list_404(self): self.run_case('artifact-list', '404', 22, 22)
    def test_zip_404(self): self.run_case('artifact-zip', '404', 22, 22, zip_attempts=3)
    def test_zip_404_recovers(self): self.run_case('artifact-zip', '404', 22, zip_attempts=2, zip_fail_count=1)
    def test_zip_404_recovers_last_attempt(self): self.run_case('artifact-zip', '404', 22, zip_attempts=3, zip_fail_count=2)
    def test_zip_403_no_retry(self): self.run_case('artifact-zip', '403', 22, 22)
    def test_jobs_404(self): self.run_case('attempt-jobs', '404', 22, 22)
    def test_timeout(self): self.run_case('artifact-zip', '000', 28, 28)
    def test_403(self): self.run_case('attempt-jobs', '403', 22, 22)
    def test_redirect_without_follow(self): self.run_case('artifact-list', '302', 0, 1)
    def test_invalid_status(self): self.run_case('artifact-zip', 'FAKE_SECRET', 0, 1)
    def test_partial_200(self): self.run_case('artifact-zip', '200', 18, 18)
    def test_empty_then_one(self): self.run_case(listing_mode='empty_then_one', polls=2)
    def test_empty_exhausted(self): self.run_case(expected=1, listing_mode='empty', polls=5, listing_failure=True)
    def test_duplicate_no_retry(self): self.run_case(expected=1, listing_mode='duplicate', listing_failure=True)
    def test_inconsistent_no_retry(self): self.run_case(expected=1, listing_mode='inconsistent', listing_failure=True)
    def test_malformed_no_retry(self): self.run_case(expected=1, listing_mode='malformed', listing_failure=True)
    def test_boolean_no_retry(self): self.run_case(expected=1, listing_mode='boolean', listing_failure=True)
    def test_wrong_type_no_retry(self): self.run_case(expected=1, listing_mode='wrong_type', listing_failure=True)
    def test_one_missing_no_retry(self): self.run_case(expected=1, listing_mode='one_missing', listing_failure=True)


if __name__ == '__main__':
    unittest.main(verbosity=2)
