"""Bridge docker exec's pipes to an interactive PTY inside the container."""
import errno
import json
import os
from pathlib import Path
import pty
import select
import sys
import termios

root = Path('/work')
folder = (root / sys.argv[1]).resolve()
if not folder.is_relative_to(root) or not folder.is_dir():
    sys.exit('Папка проекта недоступна')
os.chdir(folder)
login = sys.argv[2] if len(sys.argv) > 2 else None
pid, master = pty.fork()
if pid == 0:
    os.environ.update(TERM='xterm-256color', HISTFILE='/dev/null',
                      PS1=r'\[\e[1;36m\]\w\[\e[0m\] \$ ')
    if login == 'codex':
        os.execlp('codex', 'codex', 'login', '--device-auth')
    if login == 'claude':
        os.execlp('claude', 'claude', 'auth', 'login')
    os.execlp('bash', 'bash', '--norc', '-i')

pending = b''
try:
    while True:
        ready, _, _ = select.select([0, master], [], [])
        if master in ready:
            try:
                data = os.read(master, 16384)
            except OSError as exc:
                if exc.errno == errno.EIO:
                    break
                raise
            if not data:
                break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
        if 0 in ready:
            chunk = os.read(0, 65536)
            if not chunk:
                break
            *lines, pending = (pending + chunk).split(b'\n')
            for line in lines:
                event = json.loads(line)
                if isinstance(event, list):
                    termios.tcsetwinsize(master, event)
                else:
                    data = event.encode()
                    while data:
                        data = data[os.write(master, data):]
finally:
    os.close(master)

if login:
    _, status = os.waitpid(pid, 0)
    if status != 0:
        sys.exit(1)
    auth = Path.home() / ('.codex/auth.json' if login == 'codex' else '.claude/.credentials.json')
    # The login bridge sends the credential only on the private pipe to the controller.
    print("AW_AUTH:" + json.dumps(json.loads(auth.read_text())), file=sys.stderr, flush=True)
