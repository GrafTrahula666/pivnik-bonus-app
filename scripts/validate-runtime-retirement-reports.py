"""Validate runtime retirement report completeness; not release authorization."""
import argparse
from collections import Counter
from datetime import datetime
import json
from pathlib import Path
import re
import sys

PHASES = ('canonical', 'materialized')
EXPECTED = {f'runtime-retirement-{p}.{ext}' for p in PHASES for ext in ('json', 'md')}

def require(condition, message):
    if not condition:
        raise ValueError(message)

def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'duplicate JSON key: ' + key)
        result[key] = value
    return result

def load_json(path):
    return json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=unique_pairs)

def markdown(report):
    lines = ['# Runtime patch retirement audit', '', f"Phase: `{report['phase']}`", '', f"Generated: {report['generatedAt']}", '', '## Summary', '', '| Classification | Count |', '| --- | ---: |']
    for key, count in sorted(report['summary'].items()):
        lines.append(f'| `{key}` | {count} |')
    lines.extend(['', '## Patchers', ''])
    def items(values):
        return ', '.join(f'`{x}`' for x in values) if values else 'none detected'
    for row in report['rows']:
        lines.extend([f"### `{row['script']}`", '', f"- Classification: `{row['classification']}`", '- Explicitly materialized: ' + ('yes' if row['materializedExplicitly'] else 'no'), '- Startup side effects: ' + items(row['startupSideEffects']), '- Reason: ' + row['reason'], '- Marker: ' + (f"`{row['marker']}`" if row['marker'] else 'none detected'), '- Targets: ' + items(row['targets'])])
        if row['presence']:
            entries = [f"`{x['target']}`=" + ('present' if x['present'] else 'absent') + (' (unreadable)' if x.get('unreadable') else '') for x in row['presence']]
            lines.append('- Marker presence: ' + ', '.join(entries))
        lines.append('')
    return '\n'.join(lines) + '\n'

def verify(directory, package):
    directory = Path(directory)
    require(directory.is_dir() and not directory.is_symlink(), 'invalid report directory')
    require({x.name for x in directory.iterdir()} == EXPECTED, 'report file set differs from four expected files')
    for name in EXPECTED:
        f = directory / name
        require(f.is_file() and not f.is_symlink() and f.stat().st_size > 0, 'not a nonempty regular file: ' + name)
    commands = [c.strip() for c in package['scripts']['prestart'].split('&&') if c.strip()]
    require(bool(commands), 'empty prestart chain; review required')
    materialize = {c.strip() for c in package['scripts']['materialize'].split('&&') if c.strip()}
    matches = [re.fullmatch(r'node\s+([^\s]+\.mjs)', c) for c in commands]
    require(all(matches), 'unknown prestart command; review required')
    scripts = [m.group(1) for m in matches]
    require(len(scripts) == len(set(scripts)), 'duplicate prestart command')
    previous_time = None
    for phase in PHASES:
        base = directory / f'runtime-retirement-{phase}'
        report = load_json(base.with_suffix('.json'))
        require(type(report['schemaVersion']) is int and report['schemaVersion'] == 3 and report['phase'] == phase, 'schema/phase mismatch: ' + phase)
        timestamp = datetime.fromisoformat(report['generatedAt'].replace('Z', '+00:00'))
        require(timestamp.tzinfo is not None and (previous_time is None or timestamp >= previous_time), 'timestamp order invalid')
        previous_time = timestamp
        rows = report['rows']
        require([row['script'] for row in rows] == scripts, 'prestart coverage/order mismatch: ' + phase)
        require(report['summary'] == dict(Counter(r['classification'] for r in rows)) and all(type(v) is int for v in report['summary'].values()), 'summary mismatch: ' + phase)
        require(report['policy']['unexpectedDatabaseWrites'] == [], 'unexpected database writes: ' + phase)
        for command, row in zip(commands, rows):
            require(row['materializedExplicitly'] is (command in materialize), 'materialize flag mismatch: ' + row['script'])
        require(base.with_suffix('.md').read_bytes() == markdown(report).encode('utf-8'), 'Markdown/JSON mismatch: ' + phase)
    return len(scripts)*len(PHASES)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    parser.add_argument('package', type=Path)
    args = parser.parse_args()
    try:
        count = verify(args.directory, load_json(args.package))
        print(f'PASS: 4 reports, {count} script rows; completeness only')
    except (ValueError, KeyError, TypeError, OSError, AttributeError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        sys.exit(1)
