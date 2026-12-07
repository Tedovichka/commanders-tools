"""The result of one case of the suite, written to <out>/result.json and said in one line:
    result.py <out dir> <case> <exit code> <seconds> [--record record.json] [--log file]... [--finding text]...
                [--skip reason] [--note text]...
A case passes when its program ended with 0 and it has no finding. Findings: those of record.json (qa.mjs), the lines
of the logs with "FINDING:" or starting with "FAIL", and those given. A case that ended otherwise without a finding gets
the last lines of its first log as one, so that every failure says why."""
import json
import os
import sys


def main(argv):
    out, case, rc, seconds = argv[1], argv[2], int(argv[3]), float(argv[4])
    findings, logs, notes, skip, record = [], [], [], None, None
    rest = argv[5:]
    i = 0
    while i < len(rest):
        key, value = rest[i], rest[i + 1] if i + 1 < len(rest) else ''
        if key == '--record':
            record = value
        elif key == '--log':
            logs.append(value)
        elif key == '--finding':
            findings.append(value)
        elif key == '--note':
            notes.append(value)
        elif key == '--skip':
            skip = value
        i += 2
    if record and os.path.exists(record):
        try:
            data = json.load(open(record))
            findings += [f['text'] if isinstance(f, dict) else str(f) for f in data.get('findings', [])]
        except (ValueError, OSError) as error:
            findings.append(f'record.json could not be read: {error}')
    for path in logs:
        if not os.path.exists(path):
            continue
        for line in open(path, errors='replace'):
            line = line.rstrip()
            if 'FINDING:' in line and not (record and os.path.exists(record)):
                findings.append(line.split('FINDING:', 1)[1].strip())
            elif line.startswith('FAIL'):
                findings.append(line[4:].strip())
    if rc != 0 and not findings and skip is None:
        tail = []
        if logs and os.path.exists(logs[0]):
            tail = [l.rstrip() for l in open(logs[0], errors='replace')][-6:]
        findings.append(f'exit {rc}: ' + ' | '.join(l for l in tail if l)[-600:])
    status = 'skip' if skip is not None else ('pass' if rc == 0 and not findings else 'fail')
    result = {'case': case, 'status': status, 'pass': status != 'fail', 'seconds': round(seconds, 1), 'exit': rc,
              'findings': findings, 'notes': notes + ([skip] if skip else []), 'dir': os.path.abspath(out)}
    with open(os.path.join(out, 'result.json'), 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    first = findings[0] if findings else (skip or (notes[0] if notes else ''))
    print(f'{status.upper():4} {case} {seconds:.0f} s{": " + first[:200] if first else ""}')
    return 0 if status != 'fail' else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
