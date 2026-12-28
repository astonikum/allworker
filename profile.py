"""Run a CLI with a temporary account profile. Frame stdout separately from auth."""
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
    if payload.get('structured'):
        schema = Path(home, 'result.schema.json')
        schema.write_text(json.dumps({
            'type': 'object', 'additionalProperties': False,
            'properties': {
                'status': {'type': 'string', 'enum': ['QUESTION', 'CONTINUE', 'DONE']},
                'answer': {'type': 'string'},
            },
            'required': ['status', 'answer'],
        }))
        payload['args'][-1:-1] = ['--output-schema', str(schema)]
    with tempfile.TemporaryFile(dir=home) as prompt, tempfile.TemporaryFile(dir=home) as errors:
        prompt.write(payload['input'].encode())
        prompt.seek(0)
        with subprocess.Popen(payload['args'], stdin=prompt, stdout=subprocess.PIPE, stderr=errors) as proc:
            for line in proc.stdout:
                print(json.dumps(['line', line.decode(errors='replace')], ensure_ascii=False), flush=True)
        errors.seek(max(0, errors.tell() - 2000))
        updated = json.loads(auth.read_text()) if auth.is_file() else None
        print(json.dumps(['exit', updated, proc.returncode, errors.read().decode(errors='replace')]))
