"""Optional local-only outbox for targeted Drivemby refresh notifications."""
import json
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
import time
import urllib.error
import urllib.request

CONFIG = Path('/etc/drivemby-refresh')
BASE = Path('/opt/docker/avecove-namer')
STATE = Path('/var/lib/drivemby-refresh')
BRIDGE = Path('/opt/banwugan-litepan-bridge/namer-changes.json')
MEDIA = {'00影', '00剧', '00漫', '00综', '00综艺'}


def publish_json(path, value):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as stream:
        json.dump(value, stream, ensure_ascii=False)
        temporary = Path(stream.name)
    temporary.replace(path)


def queue_refresh(paths):
    if not paths or not (CONFIG / 'drives.json').is_file():
        return
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=STATE, prefix='write-', delete=False) as stream:
        json.dump(sorted(set(paths)), stream, ensure_ascii=False)
        temporary = Path(stream.name)
    temporary.rename(STATE / ('event-' + temporary.name[6:] + '.json'))


def target(path, drives, roots):
    if not isinstance(path, str) or not path.startswith('/') or any(
        part in {'', '.', '..'} for part in path[1:].split('/')
    ):
        return None
    parts = PurePosixPath(path).parts
    if len(parts) < 4 or parts[2] not in MEDIA or parts[1] not in drives or parts[1] not in roots:
        return None
    prefix = PurePosixPath(roots[parts[1]])
    if not prefix.is_absolute() or '..' in prefix.parts:
        return None
    return drives[parts[1]], str(prefix.joinpath(*parts[2:]))


def contains(parent, child):
    return PurePosixPath(child).is_relative_to(PurePosixPath(parent))


def refresh(token, drive, path):
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None

    req = urllib.request.Request(
        'https://drivemby.com/api/hooks/refresh',
        data=json.dumps({'drive': drive, 'path': path}).encode(),
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
    )
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=12) as response:
        data = json.loads(response.read(16384))
    if data.get('failed'):
        return 'retry'
    if any(entry.get('found') is True for entry in data.get('refreshed', [])) or data.get('queued'):
        return 'sent'
    return 'unmatched'


def main():
    os.umask(0o077)
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    drives = json.loads((CONFIG / 'drives.json').read_text())
    roots = json.loads((BASE / 'secrets/litepan-roots.json').read_text())
    token = (CONFIG / 'token').read_text().strip()
    if not re.fullmatch(r'[A-Za-z0-9_.~+/=-]{16,512}', token):
        raise ValueError('Invalid refresh credential')
    ledger = STATE / 'ledger.json'
    if not ledger.is_file():
        publish_json(ledger, {'since': int(time.time()), 'seen': {}, 'last': {}})
    state = json.loads(ledger.read_text())
    now = int(time.time())
    files = sorted(STATE.glob('event-*.json'))
    candidates = {}
    virtuals = {}
    seen = state['seen']
    outcomes = state['outcomes'] = {p: item for p, item in state.get('outcomes', {}).items()
                                    if now - item.get('at', 0) < 30 * 86400}
    last = state['last'] = {drive: {p: t for p, t in paths.items() if now - t < 180}
                            for drive, paths in state['last'].items()}

    def add(path, source):
        key = target(path, drives, roots)
        if key:
            candidates.setdefault(key, []).append(source)
            virtuals.setdefault(key, set()).add(path)

    if BRIDGE.is_file():
        for ident, event in json.loads(BRIDGE.read_text()).get('events', {}).items():
            signature = event.get('signature')
            if signature and event.get('detectedAt', 0) >= state['since'] and seen.get(ident) != signature:
                add(event.get('path'), ('litepan', ident, signature))
    for file in files:
        for path in json.loads(file.read_text()):
            add(path, ('namer', file.name, None))

    order = sorted(candidates, key=lambda pair: (pair[0], len(PurePosixPath(pair[1]).parts), pair[1]))
    pending = set()
    statuses = {}
    count = 0
    blocked = False
    for drive, path in order:
        paths = last.setdefault(drive, {})
        covered = any(other_drive == drive and status == 'sent' and contains(other, path)
                      for (other_drive, other), status in statuses.items())
        # Recent successful notifications suppress delayed duplicates from the LitePan snapshot,
        # but not a newly completed rename that may genuinely change a path again.
        bridge_only = all(src == 'litepan' for src, _, _ in candidates[drive, path])
        if covered or (bridge_only and any(contains(other, path) for other in paths)):
            status = 'sent'
        elif blocked or count >= 6:
            status = 'retry'
        else:
            count += 1
            try:
                status = refresh(token, drive, path)
            except urllib.error.HTTPError as error:
                status = 'retry'
                blocked = error.code in {401, 403, 429}
                print(f'Drivemby request failed: HTTP {error.code}')
            except (OSError, ValueError):
                status = 'retry'
                blocked = True
                print('Drivemby request failed: connection or invalid reply')
            for virtual in virtuals[drive, path]:
                outcomes[virtual] = {'status': status, 'at': int(time.time())}
            if status == 'sent' and not bridge_only:
                paths[path] = now
            print(f'Drivemby {drive}: {status}')
        statuses[drive, path] = status
        for source, ident, signature in candidates[drive, path]:
            if status == 'retry':
                if source == 'namer':
                    pending.add(ident)
            elif source == 'litepan':
                seen[ident] = signature
    state['outcomes'] = dict(sorted(outcomes.items(), key=lambda item: -item[1]['at'])[:240])
    publish_json(ledger, state)
    for file in files:
        if file.name not in pending:
            file.unlink()


if __name__ == '__main__':
    main()
