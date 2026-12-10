"""Synthetic VK CLI 1.0.2 upload probe; never publishes to VK.
Run --self-test locally; --cli requires a loopback-only network namespace.
"""
import argparse
import hashlib
import http.client
import io
import json
import os
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

LIMIT = 2 * 1024 * 1024  # Synthetic fixture only, not a production size limit.


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def multipart_zip(content_type, body):
    require(len(body) <= LIMIT, 'Fixture multipart too large')
    require('\r' not in content_type and '\n' not in content_type, 'Invalid header')
    msg = BytesParser(policy=policy.default).parsebytes(
        b'Content-Type: ' + content_type.encode('ascii') + b'\r\n\r\n' + body)
    require(msg.get_content_type() == 'multipart/form-data' and msg.is_multipart()
            and not msg.defects, 'Invalid multipart framing')
    parts = list(msg.iter_parts())
    require(len(parts) == 1, 'Expected one multipart part')
    part = parts[0]
    require(not part.defects and part.get_content_disposition() == 'form-data'
            and part.get_param('name', header='content-disposition') == 'file'
            and part.get_filename() == 'build.zip'
            and part.get_content_type() == 'application/zip'
            and part.get('Content-Transfer-Encoding') is None, 'Unexpected upload part')
    return part.get_payload(decode=True)


def verify_zip(data, manifest):
    expected = {f['path']: (f['size'], f['sha256']) for f in manifest['files']}
    require(len(expected) == len(manifest['files']) == manifest['fileCount'], 'Duplicate manifest path')
    seen, actual = set(), {}
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for entry in archive.infolist():
            name = entry.filename
            require(name not in seen and entry.orig_filename == name, 'Duplicate or truncated ZIP path')
            seen.add(name)
            mode = stat.S_IFMT(entry.external_attr >> 16)
            require(not entry.flag_bits & 1, 'Encrypted ZIP entry')
            if entry.is_dir():
                require(mode in (0, stat.S_IFDIR) and entry.file_size == 0
                        and any(p.startswith(name) for p in expected), 'Unexpected ZIP directory')
                continue
            require(mode in (0, stat.S_IFREG) and name in expected, 'Unexpected ZIP file')
            size, sha = expected[name]
            require(entry.file_size == size <= LIMIT, 'ZIP size mismatch')
            content = archive.read(entry)
            require(len(content) == size and digest(content) == sha, 'ZIP content mismatch')
            actual[name] = (size, sha)
    require(actual == expected, 'ZIP file set mismatch')
    return len(actual)


def read_body(handler):
    transfer = handler.headers.get('Transfer-Encoding', '').lower()
    if transfer:
        require(transfer == 'chunked' and handler.headers.get('Content-Length') is None,
                'Unexpected transfer framing')
        data = bytearray()
        while True:
            line = handler.rfile.readline(128)
            require(line.endswith(b'\r\n'), 'Invalid chunk header')
            size = int(line.strip(), 16)
            require(0 <= size <= LIMIT - len(data), 'Fixture body too large')
            if size == 0:
                require(handler.rfile.readline(128) == b'\r\n', 'Unexpected trailer')
                return bytes(data)
            chunk = handler.rfile.read(size)
            require(len(chunk) == size and handler.rfile.read(2) == b'\r\n', 'Truncated chunk')
            data.extend(chunk)
    size = int(handler.headers['Content-Length'])
    require(0 <= size <= LIMIT, 'Fixture body too large')
    data = handler.rfile.read(size)
    require(len(data) == size, 'Truncated body')
    return data


def probe(cli, node):
    require({name for _, name in socket.if_nameindex()} == {'lo'},
            'Refusing CLI outside a loopback-only network namespace')
    cli = Path(cli).resolve(strict=True)
    package = json.loads((cli.parent.parent / 'package.json').read_text())
    require(package['name'] == '@vkontakte/vk-miniapps-deploy' and package['version'] == '1.0.2',
            'Wrong CLI package/version')
    repo = Path(__file__).resolve().parent.parent
    with tempfile.TemporaryDirectory(prefix='pivnik-vk-upload-probe-') as tmp:
        work = Path(tmp)
        root = work / 'vk-hosting-build'
        root.mkdir()
        for name in ('app.js', 'vk-platform.js', 'account-link.js', 'vendor/vk-bridge.js',
                     'styles.css', 'loader-fix.css', 'run/index.html', 'assets/bytes.bin'):
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(bytes(range(256)) if name.endswith('.bin') else b'resolveGatewayInput')
        base = 'https://139.100.238.159.nip.io'
        (root / 'index.html').write_text('window.__PIVNIK_VK_API_BASE__="' + base + '";')
        output = work / 'producer'
        sha = 'a' * 40
        subprocess.run([sys.executable, str(repo / 'scripts/create-vk-production-bundle.py'),
                        str(root), str(output)], check=True, timeout=30, env={
            'GITHUB_REPOSITORY': 'GrafTrahula666/pivnik-bonus-app', 'GITHUB_EVENT_NAME': 'workflow_dispatch',
            'GITHUB_REF': 'refs/heads/main', 'GITHUB_SHA': sha, 'RELEASE_SHA': sha,
            'RELEASE_CONFIRM': 'DEPLOY_PIVNIK_PRODUCTION', 'GITHUB_RUN_ID': '12',
            'GITHUB_RUN_ATTEMPT': '2', 'PIVNIK_VK_API_BASE': base})
        manifest = json.loads((output / 'manifest.json').read_bytes())
        calls, uploads, errors = [], [], []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def reply(self, value):
                data = json.dumps(value).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                path = urlsplit(self.path)
                calls.append(('GET', path.path))
                query = parse_qs(path.query)
                if path.path == '/method/apps.getGoHostingUploadServer':
                    if query.get('app_id') != ['1'] or query.get('environment') != ['2']:
                        errors.append('Unexpected fixture target')
                    self.reply({'response': {'upload_url': origin + '/upload'}})
                else:
                    # Intentionally reject createGoHostingTask and all other calls.
                    self.reply({'error': {'error_code': 999, 'error_msg': 'fixture stop'}})

            def do_POST(self):
                calls.append(('POST', self.path))
                try:
                    require(self.path == '/upload', 'Unexpected POST')
                    uploads.append(multipart_zip(self.headers['Content-Type'], read_body(self)))
                    self.reply({'fixture': True})
                except Exception as exc:
                    errors.append(type(exc).__name__ + ': ' + str(exc))
                    self.send_error(400)

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            origin = 'http://127.0.0.1:' + str(server.server_port)
            config = json.loads((repo / 'vk-hosting-config.json').read_bytes())
            require(config['static_path'] == root.name and 'bundleFile' not in config, 'Wrong tracked CLI config')
            config.update(app_id=1, api_host=origin + '/method/', oauth_host=origin + '/', noprompt=1, debug=False)
            (work / 'vk-hosting-config.json').write_text(json.dumps(config))
            (work / 'build.zip').write_bytes(b'stale archive must be replaced')
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                result = subprocess.run([str(Path(node).resolve(strict=True)), str(cli)], cwd=work,
                    env={'PATH': '/usr/bin:/bin', 'HOME': tmp, 'XDG_CONFIG_HOME': tmp,
                         'MINI_APPS_ACCESS_TOKEN': 'synthetic-not-a-credential',
                         'MINI_APPS_ENVIRONMENT': 'production'}, capture_output=True, timeout=60)
            finally:
                server.shutdown()
                thread.join()
        require(not errors, 'Fixture transport failed: ' + repr(errors))
        require(calls == [('GET', '/method/apps.getGoHostingUploadServer'), ('POST', '/upload'),
                          ('GET', '/method/apps.createGoHostingTask')], 'Unexpected CLI requests: ' + repr(calls))
        require(result.returncode != 0, 'CLI unexpectedly accepted rejected hosting task')
        require(len(uploads) == 1 and uploads[0] == (work / 'build.zip').read_bytes(),
                'Multipart ZIP differs from CLI-generated ZIP')
        count = verify_zip(uploads[0], manifest)
        print(f'PASS: CLI 1.0.2 captured multipart ZIP SHA-256={digest(uploads[0])}; {count} manifest files match; task rejected locally')


class ProbeTests(unittest.TestCase):
    def setUp(self):
        self.data = bytes(range(256)) + b'\r\n'
        self.manifest = {'fileCount': 1, 'files': [{'path': 'assets/bytes.bin',
            'size': len(self.data), 'sha256': digest(self.data)}]}

    def archive(self, entries):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w') as archive:
            for name, data in entries:
                archive.writestr(name, data)
        return stream.getvalue()

    def test_binary_multipart(self):
        data = self.archive([('assets/bytes.bin', self.data)])
        body = (b'--fixture\r\nContent-Disposition: form-data; name="file"; filename="build.zip"\r\n'
                b'Content-Type: application/zip\r\n\r\n' + data + b'\r\n--fixture--\r\n')
        self.assertEqual(multipart_zip('multipart/form-data; boundary=fixture', body), data)
        self.assertEqual(verify_zip(data, self.manifest), 1)

    def test_changed_bytes(self):
        with self.assertRaisesRegex(ValueError, 'content mismatch'):
            verify_zip(self.archive([('assets/bytes.bin', b'x' + self.data[1:])]), self.manifest)

    def test_extra_file(self):
        with self.assertRaisesRegex(ValueError, 'Unexpected ZIP file'):
            verify_zip(self.archive([('assets/bytes.bin', self.data), ('extra', b'x')]), self.manifest)

    def test_missing_file(self):
        with self.assertRaisesRegex(ValueError, 'file set mismatch'):
            verify_zip(self.archive([]), self.manifest)

    def test_duplicate_file(self):
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            verify_zip(self.archive([('assets/bytes.bin', self.data)] * 2), self.manifest)

    def test_bad_multipart(self):
        with self.assertRaisesRegex(ValueError, 'Invalid multipart'):
            multipart_zip('multipart/form-data; boundary=fixture', b'not multipart')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--self-test', action='store_true')
    mode.add_argument('--cli', nargs=2, metavar=('CLI_PATH', 'NODE_PATH'))
    args = parser.parse_args()
    if args.self_test:
        unittest.main(argv=[sys.argv[0]], verbosity=2)
    else:
        probe(*args.cli)
