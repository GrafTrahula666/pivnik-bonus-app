"""Synthetic, offline regression for the mandatory CI report validator."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

VALIDATOR = Path(__file__).resolve().parents[1] / 'scripts/validate-runtime-retirement-reports.py'
spec = importlib.util.spec_from_file_location('report_validator', VALIDATOR)
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


class ReportCompleteness(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.reports = self.root / 'reports'
        self.reports.mkdir()
        self.pkg = {'scripts': {'prestart': 'node scripts/example.mjs', 'materialize': 'node scripts/example.mjs'}}
        self.package = self.root / 'package.json'
        self.package.write_text(json.dumps(self.pkg), encoding='utf-8')
        for phase in ('canonical', 'materialized'):
            time = '2026-01-01T00:00:00.000Z' if phase == 'canonical' else '2026-01-01T00:00:01.000Z'
            report = {'schemaVersion': 3, 'phase': phase, 'generatedAt': time,
                      'summary': {'materialized-release-step': 1}, 'policy': {'unexpectedDatabaseWrites': []},
                      'rows': [{'script': 'scripts/example.mjs', 'marker': None, 'targets': [], 'presence': [],
                                'materializedExplicitly': True, 'startupSideEffects': [],
                                'classification': 'materialized-release-step', 'reason': 'fixture'}]}
            # Positive fixture is independent of the validator's Markdown renderer.
            md = ('# Runtime patch retirement audit\n\n'
                  f'Phase: `{phase}`\n\nGenerated: {time}\n\n'
                  '## Summary\n\n| Classification | Count |\n| --- | ---: |\n'
                  '| `materialized-release-step` | 1 |\n\n## Patchers\n\n'
                  '### `scripts/example.mjs`\n\n- Classification: `materialized-release-step`\n'
                  '- Explicitly materialized: yes\n- Startup side effects: none detected\n'
                  '- Reason: fixture\n- Marker: none detected\n- Targets: none detected\n\n')
            (self.reports / f'runtime-retirement-{phase}.json').write_text(json.dumps(report), encoding='utf-8')
            (self.reports / f'runtime-retirement-{phase}.md').write_text(md, encoding='utf-8')

    def reject(self, reason):
        with self.assertRaisesRegex(ValueError, reason):
            v.verify(self.reports, self.pkg)

    def mutate(self, fn, phase='materialized'):
        base = self.reports / f'runtime-retirement-{phase}'
        report = v.load_json(base.with_suffix('.json'))
        fn(report)
        base.with_suffix('.json').write_text(json.dumps(report), encoding='utf-8')
        base.with_suffix('.md').write_text(v.markdown(report), encoding='utf-8')

    def test_complete(self):
        self.assertEqual(v.verify(self.reports, self.pkg), 2)

    def test_each_required_file(self):
        for name in sorted(v.EXPECTED):
            with self.subTest(name=name):
                file = self.reports / name
                original = file.read_bytes()
                file.unlink()
                try:
                    self.reject('file set')
                finally:
                    file.write_bytes(original)

    def test_extra_file(self):
        (self.reports / 'extra.txt').write_text('extra', encoding='utf-8')
        self.reject('file set')

    def test_empty_file(self):
        (self.reports / 'runtime-retirement-materialized.md').write_bytes(b'')
        self.reject('nonempty regular')

    def test_symlink(self):
        path = self.reports / 'runtime-retirement-materialized.md'
        path.unlink()
        path.symlink_to(self.reports / 'runtime-retirement-canonical.md')
        self.reject('nonempty regular')

    def test_wrong_phase(self):
        self.mutate(lambda r: r.update(phase='canonical'))
        self.reject('schema/phase')

    def test_wrong_schema(self):
        self.mutate(lambda r: r.update(schemaVersion=2))
        self.reject('schema/phase')

    def test_missing_row_with_corrected_summary(self):
        self.mutate(lambda r: r.update(rows=[], summary={}))
        self.reject('coverage/order')

    def test_bad_summary(self):
        self.mutate(lambda r: r.update(summary={'materialized-release-step': 9}))
        self.reject('summary mismatch')

    def test_database_write_policy(self):
        self.mutate(lambda r: r['policy'].update(unexpectedDatabaseWrites=['scripts/example.mjs']))
        self.reject('unexpected database')

    def test_bad_materialize_flag(self):
        self.mutate(lambda r: r['rows'][0].update(materializedExplicitly=False))
        self.reject('materialize flag')

    def test_markdown_mismatch(self):
        (self.reports / 'runtime-retirement-materialized.md').write_text('Wrong report', encoding='utf-8')
        self.reject('Markdown/JSON')

    def test_duplicate_json_key(self):
        path = self.reports / 'runtime-retirement-canonical.json'
        path.write_text(path.read_text().replace('"schemaVersion": 3', '"schemaVersion": 3, "schemaVersion": 3'), encoding='utf-8')
        self.reject('duplicate JSON key')

    def test_reversed_timestamps(self):
        self.mutate(lambda r: r.update(generatedAt='2020-01-01T00:00:00Z'))
        self.reject('timestamp order')

    def test_empty_prestart(self):
        self.pkg['scripts']['prestart'] = ''
        self.reject('empty prestart')

    def test_unknown_command(self):
        self.pkg['scripts']['prestart'] = 'echo unexpected'
        self.reject('unknown prestart')

    def test_cli_exit_codes(self):
        cmd = [sys.executable, '-B', str(VALIDATOR), str(self.reports), str(self.package)]
        good = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(good.returncode, 0, good.stderr)
        (self.reports / 'runtime-retirement-materialized.md').unlink()
        bad = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(bad.returncode, 1, bad.stdout)
        self.assertIn('FAIL: report file set', bad.stderr)


if __name__ == '__main__':
    unittest.main(verbosity=2)
