"""Read-only Git inspector, executed in the project container."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

request = json.loads(sys.stdin.read())
root = Path.cwd()
repo = (root / request.get('repo', '.')).resolve()
if not repo.is_relative_to(root):
    sys.exit('Репозиторий за пределами проекта')


def git(*args, codes=(0,)):
    command = ['git', '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false',
               '-c', 'color.ui=false', *args]
    result = subprocess.run(command, cwd=repo, capture_output=True, timeout=15)
    if result.returncode not in codes:
        sys.exit(result.stderr.decode(errors='replace') or 'Git не выполнил команду')
    return result.stdout.decode(errors='replace')


def inspect():
    if request['op'] == 'repos':
        found = []
        for path, dirs, names in os.walk(root):
            if '.git' in dirs or '.git' in names:
                found.append(str(Path(path).relative_to(root)))
            dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules', '.venv')]
        return sorted(found)
    if not (repo / '.git').exists():
        sys.exit('Репозиторий не найден')
    if request['op'] == 'git':
        branch = git('branch', '--show-current').strip()
        head = git('rev-parse', '--verify', '--quiet', 'HEAD', codes=(0, 1)).strip()
        status = git('status', '--porcelain=v1', '-z', '--no-renames', '-uall')
        changes = [{'status': s[:2], 'name': s[3:]} for s in status.split('\0') if s]
        history = []
        if head:
            fields = git('log', '-50', '-z', '--format=%H%x00%an%x00%as%x00%s').split('\0')
            history = [fields[i:i+4] for i in range(0, len(fields)-1, 4)]
        return dict(branch=branch or head[:10], changes=changes, history=history)
    flags = ['--no-ext-diff', '--no-textconv', '--no-color', '--stat', '--patch']
    if 'commit' in request:
        sha = request['commit']
        if not re.fullmatch('[a-f0-9]{40,64}', sha):
            sys.exit('Некорректный коммит')
        diff = git('show', '--format=medium', *flags, sha, '--')
    else:
        file = request['file']
        if Path(file).is_absolute() or '..' in Path(file).parts:
            sys.exit('Некорректный путь')
        if (repo / file).is_dir() and (repo / file / ".git").exists():
            return "Вложенный репозиторий. Выберите его в списке сверху."
        literal = ':(literal)' + file
        if git('ls-files', '--others', '--exclude-standard', '--', literal):
            diff = git('diff', '--no-index', *flags, '--', '/dev/null', file, codes=(0, 1))
        else:
            staged = git('diff', '--cached', *flags, '--', literal)
            unstaged = git('diff', *flags, '--', literal)
            diff = ('В индексе\n' + staged if staged else '') + ('Рабочая папка\n' + unstaged if unstaged else '')
    return diff[:200000] + ('\nПоказаны первые 200 000 символов' if len(diff)>200000 else '')


print(json.dumps(inspect(), ensure_ascii=False))
