"""Runs inside the project container."""
import base64
import json
import os
from pathlib import Path
import sys

op, name = sys.argv[1:]
root = Path('/work')
path = (root / name).resolve()
if not path.is_relative_to(root):
    sys.exit('Путь за пределами проекта')

if op == 'files':
    items = []
    with os.scandir(path) as entries:
        for entry in entries:
            if entry.is_symlink():
                continue
            try:
                info = entry.stat(follow_symlinks=False)
            except FileNotFoundError:
                continue
            items.append(dict(name=entry.name, folder=entry.is_dir(),
                              size=info.st_size, modified=int(info.st_mtime * 1000)))
            if len(items) > 10000:
                sys.exit('В папке больше 10 000 элементов')
    print(json.dumps(items, ensure_ascii=False))
elif op == 'file':
    if not path.is_file() or path.stat().st_size > 16000000:
        sys.exit('Можно открыть файлы до 16 МБ')
    print(base64.b64encode(path.read_bytes()).decode())
elif op == 'upload':
    content = base64.b64decode(sys.stdin.read(), validate=True)
    with path.open('xb') as f:
        f.write(content)
