"""Fingerprint source files. Return content only for changes from this job."""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys

before = json.load(sys.stdin)
manifest = {}
changes = []
budget = 48000
skip = {'.git', 'node_modules', '.venv', '__pycache__', '.cache', 'coverage',
        '.ssh', '.aws', '.npmrc', '.netrc', '.pypirc', '.git-credentials',
        'credentials.json', 'auth.json', 'secrets.json'}


def fail(error):
    raise error


for folder, dirs, names in os.walk('.', onerror=fail):
    dirs[:] = [d for d in dirs if d not in skip and not d.startswith('.env')]
    for name in sorted(names):
        path = Path(folder, name)
        if name in skip or name.startswith('.env') or path.suffix.lower() in {'.key', '.pem', '.p12'}:
            continue
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode):
            continue
        digest = hashlib.sha256()
        with path.open('rb') as f:
            for chunk in iter(lambda: f.read(262144), b''):
                digest.update(chunk)
        key = str(path)
        manifest[key] = [digest.hexdigest(), info.st_mode]
        if before is not None and before.get(key) != manifest[key]:
            if info.st_size > budget:
                sys.exit('Изменения слишком велики для ревью. Разделите задачу.')
            data = path.read_bytes()
            if b'\x00' in data:
                sys.exit('Ручная проверка двоичного файла: ' + key)
            changes.append([key, 'modified' if key in before else 'created', data.decode()])
            budget -= len(data)
if before is not None:
    changes.extend([key, 'deleted'] for key in before.keys() - manifest.keys())
print(json.dumps([manifest, changes], sort_keys=True))
