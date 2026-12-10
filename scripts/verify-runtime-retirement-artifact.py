"""Bind the audit ZIP to its GitHub run/attempt and verified checkout, not approval."""
from datetime import datetime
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


class RetryableQueuedJob(ValueError):
    """The exact, unique job is queued; do not authorize any evidence yet."""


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


def verify_job(ctx, item, jobs):
    """Correlate the artifact with the successful upload step in this attempt.

    GitHub artifact metadata does not expose a producer job ID. This is a
    bounded API correlation, not an independent cryptographic job attestation.
    Compare at whole-second precision, matching the artifact timestamps.
    """
    def timestamp(value):
        require(isinstance(value, str) and re.fullmatch(
            r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})', value),
            'invalid evidence timestamp')
        return datetime.fromisoformat(value.replace('Z', '+00:00')).replace(microsecond=0)

    require(type(jobs['total_count']) is int and jobs['total_count'] == 1 and
            isinstance(jobs['jobs'], list) and len(jobs['jobs']) == 1, 'release job not unique')
    job = jobs['jobs'][0]
    require(type(job['id']) is int and job['id'] > 0, 'invalid release job ID')
    require(type(job['run_id']) is int and type(job['run_attempt']) is int and
            (job['run_id'], job['run_attempt'], job['head_sha']) ==
            (ctx['runId'], ctx['runAttempt'], ctx['headSha']), 'release job identity mismatch')
    require(job['name'] == 'Syntax, tests and dependency audit' and
            job['workflow_name'] == 'Pivnik release gate', 'unexpected release job')
    if job['status'] == 'queued':
        raise RetryableQueuedJob('exact release job queued')
    require(job['status'] in ('in_progress', 'completed'), 'release job not started')
    steps = [step for step in job['steps'] if step['name'] == 'Upload runtime retirement audit evidence']
    require(len(steps) == 1, 'audit upload step not unique')
    step = steps[0]
    require(type(step['number']) is int and step['number'] > 0 and
            step['status'] == 'completed' and step['conclusion'] == 'success', 'audit upload not successful')
    started, upload_start, created, updated, upload_end = map(timestamp, (
        job['started_at'], step['started_at'], item['created_at'], item['updated_at'], step['completed_at']))
    require(started <= upload_start <= created <= updated <= upload_end, 'artifact outside upload step window')
    if job['status'] == 'completed':
        require(upload_end <= timestamp(job['completed_at']), 'upload outside completed job window')
    else:
        require(job['completed_at'] is None, 'inconsistent running job timestamp')
    return dict(jobId=job['id'], jobName=job['name'], jobStartedAt=job['started_at'],
                uploadStepNumber=step['number'], uploadStartedAt=step['started_at'],
                uploadCompletedAt=step['completed_at'], artifactCreatedAt=item['created_at'],
                artifactUpdatedAt=item['updated_at'])


def verify(ctx, listing, data, reports, jobs):
    name = f"runtime-retirement-audit-{ctx['runId']}-{ctx['runAttempt']}"
    require(listing['total_count'] == 1 and len(listing['artifacts']) == 1, 'artifact not unique')
    item = listing['artifacts'][0]
    require(item['name'] == name and item['id'] == ctx['artifactId'], 'artifact identity mismatch')
    require(item['expired'] is False, 'artifact expired')
    run = item['workflow_run']
    require((run['id'], run['repository_id'], run['head_sha']) ==
            (ctx['runId'], ctx['repositoryId'], ctx['headSha']), 'artifact producer mismatch')
    job_evidence = verify_job(ctx, item, jobs)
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
                **ctx, artifactName=name, archiveSize=len(data), files=entries, jobEvidence=job_evidence)


def main():
    listing, archive, reports, output, jobs = map(Path, sys.argv[1:])
    checkout = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    headers = subprocess.check_output(['git', 'cat-file', '-p', checkout], text=True).split('\n\n', 1)[0]
    parents = [line[7:] for line in headers.splitlines() if line.startswith('parent ')]
    ctx = context(os.environ, checkout, parents)
    require(all(p.stat().st_size <= LIMIT for p in (listing, archive, jobs)), 'oversized evidence input')
    result = verify(ctx, json.loads(listing.read_text()), archive.read_bytes(), reports, json.loads(jobs.read_text()))
    with output.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')
    print('PASS: retirement artifact bound to checkout/run/attempt, upload job window and 4 exact report files; not approval')


if __name__ == '__main__':
    try:
        main()
    except RetryableQueuedJob:
        print('RETRY: exact release job queued', file=sys.stderr)
        sys.exit(75)
    except (ValueError, KeyError, TypeError, OSError, AttributeError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        sys.exit(1)
