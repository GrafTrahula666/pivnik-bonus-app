"""Package the exact validated VK bytes; never publish or authorize a release."""
import gzip
import hashlib
import io
import json
import os
import re
import stat
import sys
import tarfile
from pathlib import Path

REPOSITORY = 'GrafTrahula666/pivnik-bonus-app'
API_BASE = 'https://139.100.238.159.nip.io'
REQUIRED = {'index.html', 'run/index.html', 'app.js', 'vk-platform.js',
            'account-link.js', 'vendor/vk-bridge.js', 'styles.css', 'loader-fix.css'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


def create(root, output, env):
    sha = env.get('GITHUB_SHA', '')
    run = env.get('GITHUB_RUN_ID', '')
    attempt = env.get('GITHUB_RUN_ATTEMPT', '')
    require(env.get('GITHUB_REPOSITORY') == REPOSITORY and
            env.get('GITHUB_EVENT_NAME') == 'workflow_dispatch' and
            env.get('GITHUB_REF') == 'refs/heads/main' and
            env.get('RELEASE_CONFIRM') == 'DEPLOY_PIVNIK_PRODUCTION' and
            re.fullmatch(r'[0-9a-f]{40}', sha) and env.get('RELEASE_SHA') == sha and
            re.fullmatch(r'[1-9][0-9]*', run) and re.fullmatch(r'[1-9][0-9]*', attempt) and
            env.get('PIVNIK_VK_API_BASE') == API_BASE, 'Invalid production build context')
    require(stat.S_ISDIR(root.lstat().st_mode), 'Invalid bundle root')
    # Capture each regular file once; archive those same bytes, not a second read.
    snapshots = {}
    total = 0

    def visit(directory):
        nonlocal total
        for path in directory.iterdir():
            require(not re.search(r'[\\\x00-\x1f\x7f]', path.name), 'Unsafe bundle path')
            mode = path.lstat().st_mode
            if stat.S_ISDIR(mode):
                visit(path)
                continue
            require(stat.S_ISREG(mode), 'Non-regular bundle entry')
            # Refuse symlinks at open; no publication credentials in this process.
            with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
                info = os.fstat(stream.fileno())
                require(stat.S_ISREG(info.st_mode) and info.st_size <= 64 * 1024 * 1024,
                        'Invalid bundle file')
                require(len(snapshots) < 10000 and total + info.st_size <= 128 * 1024 * 1024,
                        'Bundle limits exceeded')
                data = stream.read(info.st_size + 1)
                require(len(data) == info.st_size, 'Bundle size changed while reading')
            total += len(data)
            snapshots[path.relative_to(root).as_posix()] = data

    visit(root)
    require(all(snapshots.get(name) for name in REQUIRED), 'Missing or empty VK asset')
    config = ('window.__PIVNIK_VK_API_BASE__=' + json.dumps(API_BASE) + ';').encode()
    html = snapshots['index.html']
    require(html.count(config) == 1 and html.count(b'window.__PIVNIK_VK_API_BASE__=') == 1,
            'Incorrect or ambiguous production gateway config')
    require(b'resolveGatewayInput' in snapshots['vk-platform.js'], 'Missing VK gateway routing')
    for name in ('index.html', 'run/index.html'):
        require(not re.search(rb'up\.railway\.app|vercel\.app|telegram\.org/js/telegram-web-app\.js',
                              snapshots[name], re.I), 'Forbidden VK HTML origin')
    for name, data in snapshots.items():
        require(b'vk-gateway.example.invalid' not in data.lower(), 'Fixture origin in production bundle')
    # UTF-16 sort and compact JSON match the existing Node verifier contract.
    paths = sorted(snapshots, key=lambda value: value.encode('utf-16-be'))
    files = [{'path': name, 'size': len(snapshots[name]), 'sha256': digest(snapshots[name])}
             for name in paths]
    manifest = dict(schemaVersion=1, kind='vk-production-bundle-verification',
                    productionArtifact=True, repository=REPOSITORY, event='workflow_dispatch',
                    apiBase=API_BASE, checkoutSha=sha, headSha=sha, baseSha=None,
                    runId=run, runAttempt=attempt, fileCount=len(files), files=files,
                    bundleManifestSha256=digest(encode(files)))
    output.mkdir(mode=0o700)  # No overwrite or reuse from another attempt.
    archive = output / 'bundle.tar.gz'
    with archive.open('xb') as stream:
        with (gzip.GzipFile(filename='', mode='wb', fileobj=stream, mtime=0) as compressed,
              tarfile.open(fileobj=compressed, mode='w', format=tarfile.PAX_FORMAT) as bundle):
            for name in paths:
                data = snapshots[name]
                info = tarfile.TarInfo(name)
                info.size = len(data)
                info.mode = 0o644
                bundle.addfile(info, io.BytesIO(data))
    with archive.open('rb') as stream:
        manifest['archive'] = dict(name=archive.name, size=archive.stat().st_size,
                                   sha256=hashlib.file_digest(stream, 'sha256').hexdigest())
    content = encode(manifest) + b'\n'
    require(len(content) <= 1024 * 1024, 'Manifest too large')
    with (output / 'manifest.json').open('xb') as stream:
        stream.write(content)
    print(f'VK production candidate: {len(files)} files; manifest SHA-256 {digest(content)}')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: create-vk-production-bundle.py BUNDLE OUTPUT')
    create(Path(sys.argv[1]), Path(sys.argv[2]), os.environ)
