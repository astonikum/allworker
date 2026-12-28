"""Use only the selected account's auth file, never another project's CLI history."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

payload = json.load(sys.stdin)
with tempfile.TemporaryDirectory(dir='/dev/shm') as home:
    os.environ['HOME'] = home
    auth = Path(home, '.codex/auth.json' if payload['type'] == 'codex' else '.claude/.credentials.json')
    auth.parent.mkdir(mode=0o700)
    auth.write_text(json.dumps(payload['auth']))
    if payload['type'] == 'claude':
        Path(home, '.claude.json').write_text('{"hasCompletedOnboarding":true}')
    result = subprocess.run(payload['args'], input=payload['input'].encode(), capture_output=True)
    updated = json.loads(auth.read_text()) if auth.is_file() else None
    print(json.dumps([updated, result.returncode, result.stdout.decode(errors='replace'),
                      result.stderr[-2000:].decode(errors='replace')]))
