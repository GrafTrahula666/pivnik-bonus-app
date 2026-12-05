"""Bind the audit ZIP to its GitHub run/attempt and verified checkout, not approval."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import zipfile

REPO = 'GrafTrahula666/pivnik-bonus-app'
LIMIT = 1024 * 1024
EXPECTED = {f'runtime-retirement-{p}.{ext}' for p in ('canonical', 'materialized') for ext in ('json', 'md')}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def context(env, checkout, parents):
    def positive(key):
        value = env[key]
        require(re.fullmatch(r'[1-9][0-9]*', value), 'invalid ' + key)
        return int(value)
    def sha(value):
        require(re.fullmatch(r'[0-9a-f]{40}', value), 'invalid commit SHA')
        return value
    require(env['GITHUB_REPOSITORY'] == REPO, 'wrong repository')
    require(sha(checkout) == sha(env['GITHUB_SHA']), 'checkout mismatch')
    event = env['GITHUB_EVENT_NAME']
    require(event in ('pull_request', 'push', 'workflow_dispatch'), 'unexpected event')
    head, base = checkout, None
    if event == 'pull_request':
        head, base = sha(env['AUDIT_PR_HEAD']), sha(env['AUDIT_PR_BASE'])
        require(parents == [base, head], 'PR merge parents mismatch')
    else:
        require(not env.get('AUDIT_PR_HEAD') and not env.get('AUDIT_PR_BASE'), 'unexpected PR identity')
    digest = env['AUDIT_ARTIFACT_DIGEST']
    require(re.fullmatch(r'[0-9a-f]{64}', digest), 'invalid upload digest')
    return dict(repository=REPO, repositoryId=positive('GITHUB_REPOSITORY_ID'), event=event,
                ref=env['GITHUB_REF'], checkoutSha=checkout, headSha=head, baseSha=base,
                runId=positive('GITHUB_RUN_ID'), runAttempt=positive('GITHUB_RUN_ATTEMPT'),
                artifactId=positive('AUDIT_ARTIFACT_ID'), archiveSha256=digest)


def verify(ctx, listing, data, reports):
    name = f"runtime-retirement-audit-{ctx['runId']}-{ctx['runAttempt']}"
    require(listing['total_count'] == 1 and len(listing['artifacts']) == 1, 'artifact not unique')
    item = listing['artifacts'][0]
    require(item['name'] == name and item['id'] == ctx['artifactId'], 'artifact identity mismatch')
    require(item['expired'] is False, 'artifact expired')
    run = item['workflow_run']
    require((run['id'], run['repository_id'], run['head_sha']) ==
            (ctx['runId'], ctx['repositoryId'], ctx['headSha']), 'artifact producer mismatch')
    digest = hashlib.sha256(data).hexdigest()
    require(0 < len(data) <= LIMIT and item['size_in_bytes'] == len(data), 'archive size mismatch')
    require(item['digest'] == 'sha256:' + digest and digest == ctx['archiveSha256'], 'archive digest mismatch')
    require(reports.is_dir() and not reports.is_symlink() and
            {p.name for p in reports.iterdir()} == EXPECTED, 'local report set mismatch')
    entries = []
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        infos = archive.infolist()
        require(len(infos) == len(EXPECTED) and {i.filename for i in infos} == EXPECTED, 'ZIP report set mismatch')
        for info in sorted(infos, key=lambda i: i.filename):
            path = reports / info.filename
            require(path.is_file() and not path.is_symlink(), 'nonregular local report')
            require(not info.is_dir() and (info.create_system != 3 or stat.S_ISREG(info.external_attr >> 16)), 'nonregular ZIP entry')
            require(0 < info.file_size <= LIMIT and path.stat().st_size == info.file_size, 'report size mismatch')
            payload = archive.read(info)
            require(payload == path.read_bytes(), 'report bytes mismatch')
            entries.append(dict(path=info.filename, size=len(payload), sha256=hashlib.sha256(payload).hexdigest()))
    return dict(schemaVersion=1, kind='runtime-retirement-artifact-binding', releaseAuthorization=False,
                **ctx, artifactName=name, archiveSize=len(data), files=entries)


def main():
    listing, archive, reports, output = map(Path, sys.argv[1:])
    checkout = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    headers = subprocess.check_output(['git', 'cat-file', '-p', checkout], text=True).split('\n\n', 1)[0]
    parents = [line[7:] for line in headers.splitlines() if line.startswith('parent ')]
    ctx = context(os.environ, checkout, parents)
    require(listing.stat().st_size <= LIMIT and archive.stat().st_size <= LIMIT, 'oversized evidence input')
    result = verify(ctx, json.loads(listing.read_text()), archive.read_bytes(), reports)
    with output.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')
    print('PASS: retirement artifact bound to checkout/run/attempt and 4 exact report files; not approval')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, AttributeError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        sys.exit(1)
