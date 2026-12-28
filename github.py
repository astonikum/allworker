"""Install a validated GitHub profile atomically, only on the container tmpfs."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

account = json.load(sys.stdin)
root = Path('/dev/shm/aw-gh')
os.umask(0o077)
try:
    root.mkdir(exist_ok=True)
    if root.is_symlink() or root.stat().st_uid != os.getuid():
        sys.exit('config')
    root.chmod(0o700)
    with tempfile.TemporaryDirectory(dir=root) as staging:
        profile = Path(staging, 'hosts.yml')
        profile.write_text(json.dumps({'github.com': {
            'user': account['login'], 'oauth_token': account['key'], 'git_protocol': 'https'
        }}))
        env = dict(os.environ, GH_CONFIG_DIR=staging, GH_PROMPT_DISABLED='1')
        # Configure the helper against the staged profile before replacing a working token.
        result = subprocess.run(['gh', 'auth', 'setup-git', '--hostname', 'github.com'],
                                cwd=staging, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if result.returncode:
            sys.exit('setup-git')
        profile.replace(root / 'hosts.yml')
except FileNotFoundError:
    sys.exit('missing')
except OSError:
    sys.exit('config')
