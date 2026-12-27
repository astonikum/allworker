"""Read the CLI account limits and model catalog without starting a turn."""
import json
import subprocess

proc = subprocess.Popen(['codex', 'app-server'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL, text=True)


def rpc(method, params=None):
    request = {'method': method, 'id': 1}
    if params is not None:
        request['params'] = params
    print(json.dumps(request), file=proc.stdin, flush=True)
    for line in proc.stdout:
        response = json.loads(line)
        if response.get('id') == 1:
            return response.get('result') or {}
    raise RuntimeError('Codex disconnected')


try:
    rpc('initialize', {'clientInfo': {'name': 'allworker', 'version': '1.0.0'}})
    print('{"method":"initialized"}', file=proc.stdin, flush=True)
    limits = rpc('account/rateLimits/read')
    models = rpc('model/list', {})
    print(json.dumps({'limits': limits, 'models': models.get('data', [])}))
finally:
    proc.terminate()
