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
    end = step.index('          python3 -B scripts/verify-runtime-retirement-artifact.py', start)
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
  if [[ "$label" == "$FAIL_LABEL" ]]; then
    echo 'FAKE_SECRET https://signed.example/private?signature=FAKE_SIGNATURE' >&2
    printf '%s' "$FAIL_CODE"
    return "$FAIL_RC"
  fi
  printf 'fixture' > "$dest"
  printf 200
}
'''


class Readback(unittest.TestCase):
    def run_case(self, label='', code='200', rc=0, expected=0):
        with tempfile.TemporaryDirectory() as d:
            script = HARNESS + readback_block() + "printf 'VALIDATOR_REACHED\\n'\n"
            p = subprocess.run(['bash', '-c', script],
                               env={**os.environ, 'TMPDIR': d, 'FAIL_LABEL': label,
                                    'FAIL_CODE': code, 'FAIL_RC': str(rc)},
                               capture_output=True, text=True, timeout=10)
            log = p.stdout + p.stderr
            self.assertEqual(p.returncode, expected, log)
            for secret in ('FAKE_SECRET', 'FAKE_SIGNATURE', 'https://'):
                self.assertNotIn(secret, log)
            calls = Path(d, 'calls').read_text().splitlines()
            all_calls = ['artifact-list', 'artifact-zip', 'attempt-jobs']
            self.assertEqual(calls, all_calls[:all_calls.index(label) + 1] if label else all_calls)
            if label:
                self.assertNotIn('VALIDATOR_REACHED', log)
                status = code if len(code) == 3 and code.isascii() and code.isdigit() else 'unknown'
                self.assertIn(f'endpoint={label} http={status} curl_exit={rc}', log)
            else:
                self.assertIn('VALIDATOR_REACHED', log)
                for name in all_calls:
                    self.assertIn(f'endpoint={name} http=200', log)

    def test_success(self): self.run_case()
    def test_list_404(self): self.run_case('artifact-list', '404', 22, 22)
    def test_zip_404(self): self.run_case('artifact-zip', '404', 22, 22)
    def test_jobs_404(self): self.run_case('attempt-jobs', '404', 22, 22)
    def test_timeout(self): self.run_case('artifact-zip', '000', 28, 28)
    def test_403(self): self.run_case('attempt-jobs', '403', 22, 22)
    def test_redirect_without_follow(self): self.run_case('artifact-list', '302', 0, 1)
    def test_invalid_status(self): self.run_case('artifact-zip', 'FAKE_SECRET', 0, 1)
    def test_partial_200(self): self.run_case('artifact-zip', '200', 18, 18)


if __name__ == '__main__':
    unittest.main(verbosity=2)
