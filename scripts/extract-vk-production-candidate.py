"""Offline extraction only: never authorizes or publishes a release."""
import gzip
import hashlib
import io
import json
import re
import shutil
import stat
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

MIB = 1024 * 1024
MAX_ZIP = 160 * MIB
MAX_TAR = 144 * MIB
MAX_FILE = 64 * MIB
MAX_TOTAL = 128 * MIB
MAX_FILES = 10000
REQUIRED = {'index.html', 'run/index.html', 'app.js', 'vk-platform.js',
            'account-link.js', 'vendor/vk-bridge.js', 'styles.css', 'loader-fix.css'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def hex_string(value, length):
    return isinstance(value, str) and re.fullmatch(r'[0-9a-f]{%d}' % length, value)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Duplicate manifest key')
        result[key] = value
    return result


def safe_path(name):
    require(isinstance(name, str) and 0 < len(name.encode('utf-8')) <= 1024 and
            not re.search(r'[\\:\x00-\x1f\x7f]', name), 'Unsafe bundle path')
    parts = name.split('/')
    require(len(parts) <= 32 and all(p not in ('', '.', '..') for p in parts),
            'Unsafe bundle path')
    return name


def extract_candidate(zip_path, output, sha, run_id, attempt, zip_sha, manifest_sha):
    # All expected values must come from authenticated release evidence, not this ZIP.
    require(hex_string(sha, 40) and hex_string(zip_sha, 64) and hex_string(manifest_sha, 64) and
            re.fullmatch(r'[1-9][0-9]*', run_id) and re.fullmatch(r'[1-9][0-9]*', attempt),
            'Invalid trusted binding')
    require(not output.exists() and not output.is_symlink(), 'Output already exists')
    with zip_path.open('rb') as stream:
        outer = stream.read(MAX_ZIP + 1)
    require(0 < len(outer) <= MAX_ZIP and digest(outer) == zip_sha, 'ZIP size or digest mismatch')
    with zipfile.ZipFile(io.BytesIO(outer)) as candidate:
        entries = candidate.infolist()
        require(len(entries) == 2 and {e.filename for e in entries} ==
                {'manifest.json', 'bundle.tar.gz'}, 'Unexpected ZIP members')
        for entry in entries:
            limit = MIB if entry.filename == 'manifest.json' else MAX_TAR
            mode = (entry.external_attr >> 16) & 0xFFFF
            require(entry.orig_filename == entry.filename and not entry.is_dir() and
                    stat.S_IFMT(mode) in (0, stat.S_IFREG) and not entry.flag_bits & 1 and
                    entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) and
                    0 < entry.file_size <= limit, 'Unsafe ZIP member')
        manifest_bytes = candidate.read('manifest.json')
        archive = candidate.read('bundle.tar.gz')
    require(len(manifest_bytes) <= MIB and digest(manifest_bytes) == manifest_sha,
            'Manifest digest mismatch')
    manifest = json.loads(manifest_bytes.decode('utf-8'), object_pairs_hook=unique_object)
    require(type(manifest) is dict and type(manifest.get('schemaVersion')) is int and
            manifest['schemaVersion'] == 1 and manifest.get('productionArtifact') is True and
            manifest.get('kind') == 'vk-production-bundle-verification' and
            manifest.get('repository') == 'GrafTrahula666/pivnik-bonus-app' and
            manifest.get('event') == 'workflow_dispatch' and
            manifest.get('apiBase') == 'https://139.100.238.159.nip.io' and
            manifest.get('checkoutSha') == sha and manifest.get('headSha') == sha and
            'baseSha' in manifest and manifest['baseSha'] is None and
            manifest.get('runId') == run_id and manifest.get('runAttempt') == attempt,
            'Invalid manifest identity')
    expected_archive = manifest.get('archive')
    require(type(expected_archive) is dict and type(expected_archive.get('size')) is int and
            expected_archive == {'name': 'bundle.tar.gz', 'size': len(archive),
                                 'sha256': digest(archive)}, 'Inner archive digest or size mismatch')
    files = manifest.get('files')
    require(type(files) is list and 0 < len(files) <= MAX_FILES and
            type(manifest.get('fileCount')) is int and manifest['fileCount'] == len(files),
            'Invalid manifest file count')
    expected = {}
    total = 0
    for entry in files:
        require(type(entry) is dict and set(entry) == {'path', 'size', 'sha256'}, 'Invalid file entry')
        path = safe_path(entry['path'])
        size = entry['size']
        require(path not in expected and type(size) is int and 0 <= size <= MAX_FILE and
                hex_string(entry['sha256'], 64), 'Invalid or duplicate file entry')
        total += size
        require(total <= MAX_TOTAL, 'Bundle size limit exceeded')
        expected[path] = entry
    require(all(name in expected and expected[name]['size'] > 0 for name in REQUIRED),
            'Missing or empty VK asset')
    require(list(expected) == sorted(expected, key=lambda p: p.encode('utf-16-be')),
            'Manifest file ordering mismatch')
    for path in expected:
        parts = path.split('/')
        require(all('/'.join(parts[:i]) not in expected for i in range(1, len(parts))),
                'Conflicting bundle paths')
    canonical = json.dumps(files, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    require(digest(canonical) == manifest.get('bundleManifestSha256'), 'File manifest digest mismatch')
    # Bound expanded tar bytes before parsing, including metadata and padding.
    snapshots = {}
    with tempfile.TemporaryFile() as raw, gzip.GzipFile(fileobj=io.BytesIO(archive)) as compressed:
        expanded = 0
        while chunk := compressed.read(MIB):
            expanded += len(chunk)
            require(expanded <= MAX_TAR, 'Expanded tar size limit exceeded')
            raw.write(chunk)
        raw.seek(0)
        with tarfile.open(fileobj=raw, mode='r:') as bundle:
            for member in bundle:
                path = safe_path(member.name)
                require(member.type == tarfile.REGTYPE and member.sparse is None and
                        set(member.pax_headers) <= {'path'} and path in expected and path not in snapshots,
                        'Unsafe or unexpected tar member')
                entry = expected[path]
                require(member.size == entry['size'], 'Tar member size mismatch')
                with bundle.extractfile(member) as content:
                    data = content.read(member.size + 1)
                require(len(data) == member.size and digest(data) == entry['sha256'],
                        'Tar member digest mismatch')
                snapshots[path] = data
            raw.seek(bundle.offset)
            tail = raw.read(MAX_TAR + 1)
            require(len(tail) >= 1024 and not any(tail), 'Invalid tar terminator or trailing data')
    require(set(snapshots) == set(expected), 'Missing tar member')
    # No generic extractall; create only verified regular files in a new private root.
    # The caller must provide an isolated runner directory and prevent later mutation.
    output.mkdir(mode=0o700)
    try:
        for path, data in snapshots.items():
            target = output / path
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with target.open('xb') as stream:
                stream.write(data)
    except BaseException:
        shutil.rmtree(output)
        raise
    return manifest_bytes


if __name__ == '__main__':
    emit_manifest = len(sys.argv) == 9 and sys.argv[8] == '--emit-manifest'
    if len(sys.argv) != 8 and not emit_manifest:
        raise SystemExit('Usage: extract-vk-production-candidate.py ZIP OUTPUT SHA RUN ATTEMPT ZIP_SHA256 MANIFEST_SHA256 [--emit-manifest]')
    manifest_bytes = extract_candidate(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:8])
    if emit_manifest:
        # Exact already-authenticated bytes, not a second archive read.
        sys.stdout.buffer.write(manifest_bytes)
    else:
        print(f'Verified VK candidate: {json.loads(manifest_bytes)["fileCount"]} files; manifest SHA-256 {sys.argv[7]}')
