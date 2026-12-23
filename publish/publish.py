#!/usr/bin/env python3
"""Builds the public snapshot of a repo for GitHub: the tree of one ref, with the names of the build host and the
work folders made generic, checked for personal and machine information. Prints the hits and exits 1 if any remain.

    publish.py <repo> <ref> <out dir>

The out dir gets tree/ (the files) and hits.txt. Nothing of git history goes along: GitHub gets one commit per
publish, on top of the last one (publish.sh).
"""
import io, os, re, shutil, subprocess, sys, tarfile

# Names of our machines and folders inside code and paths: renamed mechanically, by a file outside git.
RENAMES = []
for line in open(os.path.expanduser(os.environ.get('PUBLISH_RENAMES', '~/.config/commanders/publish-renames.tsv')), encoding='utf-8'):
    line = line.rstrip('\n')
    if line and not line.startswith('#'):
        a, b = line.split('\t', 1)
        RENAMES.append((re.compile(a), b))
# Not published at all: scripts of one developer's own machines.
# The pictures of the game's own art that a check compares with (the Generals check's references): EA's, not ours to publish.
EXCLUDE = re.compile(r'^deploy/mac/|^test/coord/generals-ref/')
PATH_RENAMES = [(rx, rep) for rx, rep in RENAMES if rx.pattern.islower() and '/' not in rep and ' ' not in rep][:1]

# What must not be in a public snapshot at all.
# What must not be in a public snapshot: key<TAB>regex per line, in a file outside git (it names the very strings it
# looks for). Without the file nothing is published.
GUARD_FILE = os.path.expanduser(os.environ.get('PUBLISH_GUARD', '~/.config/commanders/publish-guard.tsv'))
GUARD = []
for line in open(GUARD_FILE, encoding='utf-8'):
    line = line.rstrip('\n')
    if line and not line.startswith('#'):
        k, v = line.split('\t', 1)
        GUARD.append((k, v))
GUARD = [(k, re.compile(v)) for k, v in GUARD]
# Translations for players keep their script (Cyrillic) and names of languages.
CYR_OK = re.compile(r'(^|/)i18n/|texts\.json$|values-(ru|uk)/|Lobby\.Client/Services/Strings\.cs$')
LANG_NAMES = re.compile('Русский|Українська')


def main():
    repo, ref, out = sys.argv[1:4]
    tree = os.path.join(out, 'tree')
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(tree)
    files = subprocess.run(['git', '-C', repo, 'ls-tree', '-r', '-z', '--name-only', ref], check=True,
                           capture_output=True).stdout.split(b'\0')
    # Only the files of this project are checked; the engine's upstream files are as upstream has them.
    own = None
    base = os.environ.get('UPSTREAM_BASE')
    if base:
        own = set(subprocess.run(['git', '-C', repo, 'diff', '--name-only', '-z', base, ref], check=True,
                                 capture_output=True).stdout.split(b'\0'))
    arch = subprocess.run(['git', '-C', repo, 'archive', '--format=tar', ref], check=True, capture_output=True).stdout
    hits = []
    with tarfile.open(fileobj=io.BytesIO(arch)) as t:
        for m in t.getmembers():
            if not m.isfile():
                continue
            name = m.name
            if EXCLUDE.search(name):
                continue
            for rx, rep in PATH_RENAMES:
                name = rx.sub(rep, name)
            data = t.extractfile(m).read()
            text = None
            if b'\0' not in data[:8000]:
                try:
                    text = data.decode('utf-8')
                except UnicodeDecodeError:
                    pass
            if text is not None:
                for rx, rep in RENAMES:
                    text = rx.sub(rep, text)
                data = text.encode('utf-8')
                if own is None or m.name.encode() in own:
                    for n, line in enumerate(text.split('\n'), 1):
                        for k, rx in GUARD:
                            if k == 'cyrillic' and (CYR_OK.search(m.name) or not rx.search(LANG_NAMES.sub('', line))):
                                continue
                            if rx.search(line):
                                hits.append(f'{k}\t{name}:{n}\t{line.strip()[:160]}')
            dst = os.path.join(tree, name)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, 'wb') as f:
                f.write(data)
            os.chmod(dst, m.mode & 0o777)
    with open(os.path.join(out, 'hits.txt'), 'w') as f:
        f.write('\n'.join(hits) + ('\n' if hits else ''))
    print(f'{len(files) - 1} files, {len(hits)} hits')
    sys.exit(1 if hits else 0)


main()
