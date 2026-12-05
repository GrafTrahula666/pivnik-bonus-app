import copy
import hashlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('binding', Path(__file__).resolve().parents[1] / 'scripts/verify-runtime-retirement-artifact.py')
binding = importlib.util.module_from_spec(spec)
spec.loader.exec_module(binding)


class Binding(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.reports = Path(self.temp.name)
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w') as archive:
            for name in sorted(binding.EXPECTED):
                data = name.encode()
                path = self.reports / name
                path.write_bytes(data)
                archive.write(path, name)
        self.data = stream.getvalue()
        self.env = dict(GITHUB_REPOSITORY=binding.REPO, GITHUB_REPOSITORY_ID='123', GITHUB_EVENT_NAME='pull_request',
                        GITHUB_REF='refs/pull/496/merge', GITHUB_SHA='a'*40, AUDIT_PR_HEAD='b'*40,
                        AUDIT_PR_BASE='c'*40, GITHUB_RUN_ID='42', GITHUB_RUN_ATTEMPT='2', AUDIT_ARTIFACT_ID='99',
                        AUDIT_ARTIFACT_DIGEST=hashlib.sha256(self.data).hexdigest())
        self.parents = ['c'*40, 'b'*40]
        self.ctx = binding.context(self.env, 'a'*40, self.parents)
        self.listing = dict(total_count=1, artifacts=[dict(id=99, name='runtime-retirement-audit-42-2',
            expired=False, size_in_bytes=len(self.data), digest='sha256:'+self.ctx['archiveSha256'],
            workflow_run=dict(id=42, repository_id=123, head_sha='b'*40))])

    def verify(self, listing=None, data=None):
        return binding.verify(self.ctx, self.listing if listing is None else listing,
                              self.data if data is None else data, self.reports)

    def test_valid(self):
        result = self.verify()
        self.assertEqual(len(result['files']), 4)
        self.assertEqual(result['checkoutSha'], 'a'*40)
        self.assertEqual(result['headSha'], 'b'*40)
        self.assertFalse(result['releaseAuthorization'])

    def test_non_pr(self):
        for event in ('push', 'workflow_dispatch'):
            env = dict(self.env, GITHUB_EVENT_NAME=event, AUDIT_PR_HEAD='', AUDIT_PR_BASE='')
            self.assertEqual(binding.context(env, 'a'*40, [])['headSha'], 'a'*40)

    def test_wrong_context(self):
        for key, value in [('GITHUB_REPOSITORY','other/repo'), ('GITHUB_SHA','d'*40), ('GITHUB_RUN_ID','0'),
                           ('GITHUB_RUN_ATTEMPT','01'), ('AUDIT_ARTIFACT_ID',''), ('AUDIT_ARTIFACT_DIGEST','bad'),
                           ('AUDIT_PR_HEAD','d'*40), ('GITHUB_EVENT_NAME','schedule')]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                binding.context(dict(self.env, **{key:value}), 'a'*40, self.parents)
        with self.assertRaises(ValueError):
            binding.context(self.env, 'a'*40, list(reversed(self.parents)))

    def test_wrong_artifact(self):
        for key, value in [('id',98), ('name','runtime-retirement-audit-42-1'), ('expired',True),
                           ('size_in_bytes',1), ('digest','sha256:'+'0'*64)]:
            listing = copy.deepcopy(self.listing)
            listing['artifacts'][0][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.verify(listing)

    def test_wrong_producer(self):
        for key, value in [('id',43), ('repository_id',124), ('head_sha','a'*40)]:
            listing = copy.deepcopy(self.listing)
            listing['artifacts'][0]['workflow_run'][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.verify(listing)

    def test_incomplete_listing(self):
        for count, artifacts in [(0, []), (2, self.listing['artifacts']), (1, self.listing['artifacts']*2)]:
            with self.subTest(count=count), self.assertRaises(ValueError):
                self.verify(dict(total_count=count, artifacts=artifacts))

    def test_changed_archive(self):
        with self.assertRaises(ValueError):
            self.verify(data=self.data[:-1]+bytes([self.data[-1]^1]))

    def test_changed_local_report(self):
        path = next(self.reports.iterdir())
        path.write_bytes(b'X'*path.stat().st_size)
        with self.assertRaises(ValueError):
            self.verify()

    def test_rehashed_wrong_zip(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w') as archive:
            archive.writestr('unexpected.json', '{}')
        data = stream.getvalue()
        digest = hashlib.sha256(data).hexdigest()
        self.ctx['archiveSha256'] = digest
        self.listing['artifacts'][0].update(digest='sha256:'+digest, size_in_bytes=len(data))
        with self.assertRaises(ValueError):
            self.verify(data=data)


if __name__ == '__main__':
    unittest.main()
