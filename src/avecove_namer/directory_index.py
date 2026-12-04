"""Local directory index plus a bounded, independent TMDb Chinese-name cache."""
import json
from contextlib import contextmanager
import fcntl
from itertools import zip_longest
import os
from pathlib import Path, PurePosixPath
import sqlite3
import time
from .tmdb import TMDBClient, TMDBError

INDEX_PATH = Path(os.getenv('AVECOVE_DIRECTORY_INDEX', '/opt/docker/avecove-namer/directory-index.json'))
ZH_TITLE_PATH = Path(os.getenv('AVECOVE_TMDB_ZH_CACHE', str(INDEX_PATH.with_name('tmdb-zh-names.json'))))
PROVIDERS = {'115', '123', 'Baidu', 'GuangYa'}
MEDIA_FOLDERS = {'00影', '00剧', '00漫', '00综', '00综艺'}


def _record(path):
    if not isinstance(path, str) or not path.startswith('/') or any(
        part in {'', '.', '..'} for part in path[1:].split('/')
    ):
        return None
    parts = PurePosixPath(path).parts
    if len(parts) < 4 or parts[1] not in PROVIDERS or parts[2] not in MEDIA_FOLDERS:
        return None
    if len(parts) == 4 and len(parts[-1]) <= 3 and parts[-1][:2].isdigit():
        return None  # Category, not a work.
    if any('待入库' in part for part in parts[3:]):
        return None
    return {'name': parts[-1], 'path': path, 'provider': parts[1], 'kind': 'movie' if parts[2] == '00影' else 'tv'}


@contextmanager
def _index_lock(shared=False):
    lock = INDEX_PATH.with_suffix('.lock')
    fd = os.open(lock, os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(fd, 'rb+') as stream:
        fcntl.flock(stream, fcntl.LOCK_SH if shared else fcntl.LOCK_EX)
        yield


def _changes_path():
    return INDEX_PATH.with_name(INDEX_PATH.stem + '-namer.json')


def _scopes_path():
    return INDEX_PATH.with_name(INDEX_PATH.stem + '-scopes.json')


def _scopes():
    try:
        data = json.loads(_scopes_path().read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _with_scopes(items, scopes):
    rows = {row['path']: row for row in items}
    for root, value in sorted(scopes.items(), key=lambda pair: pair[1]['capturedAt']):
        prefix = root + '/'
        refreshed = {row['path']: row for row in value['items']}
        rows = {path: row for path, row in rows.items()
                if not path.startswith(prefix) or prefix + path[len(prefix):].split('/', 1)[0] in refreshed}
        def identity(row):
            return (str(row['accountId']), str(row['directoryId'])) if row.get('accountId') and row.get('directoryId') else None
        moved_ids = {identity(row): path for path, row in refreshed.items() if identity(row)}
        moved_from = {path for path, row in rows.items() if identity(row) in moved_ids and
                      moved_ids[identity(row)] != path}
        if moved_from:
            rows = {path: row for path, row in rows.items()
                    if not any(path == old or path.startswith(old + '/') for old in moved_from)}
        rows.update(refreshed)
    return sorted(rows.values(), key=lambda row: row['path'])


def publish_scope(root, items, captured_at):
    rows = []
    for item in items:
        name = item.get('name')
        if not isinstance(name, str) or '/' in name or name in {'', '.', '..'}:
            raise ValueError('目录数据不完整，旧索引保留')
        row = _record(root + '/' + name)
        if row:
            rows.append({**row, 'parentPath': root, 'directoryId': item.get('file_id') or None,
                         'accountId': item.get('account_id') or None})
    if len({row['path'] for row in rows}) != len(rows):
        raise ValueError('同一来源返回重名目录，旧索引保留')
    with _index_lock():
        data = _scopes()
        if data.get(root, {}).get('capturedAt', 0) > captured_at:
            return len(data[root]['items'])
        data[root] = {'capturedAt': captured_at, 'items': rows}
        write_private_json(_scopes_path(), data)
        if not INDEX_PATH.is_file():
            write_private_json(INDEX_PATH, {'version':1, 'generatedAt':None, 'items':[]})
    return len(rows)


def _read_changes():
    try:
        changes = json.loads(_changes_path().read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {'batches': [], 'updatedAt': None}
    if not isinstance(changes.get('batches'), list):
        raise ValueError('Invalid local directory changes')
    return changes


def _merge(items, batches):
    rows = {row['path']: row for row in items}
    for batch in batches:
        for source, target in batch['renames']:
            for path in tuple(rows):
                if path == source or path.startswith(source + '/'):
                    prior = rows.pop(path)
                    moved = _record(target + path[len(source):])
                    if moved:
                        rows.setdefault(moved['path'], {**prior, **moved, 'parentPath':str(PurePosixPath(moved['path']).parent)})
            row = _record(target)
            if row:
                rows.setdefault(target, row)
        for path in batch['added']:
            row = _record(path)
            if row:
                rows.setdefault(path, row)
    return sorted(rows.values(), key=lambda row: row['path'])


def read_index(*, include_scope_evidence=False):
    if not INDEX_PATH.is_file():
        raise FileNotFoundError(INDEX_PATH)
    with _index_lock(shared=True):
        index = json.loads(INDEX_PATH.read_text(encoding='utf-8'))
        if index.get('version') != 1 or not isinstance(index.get('items'), list):
            raise ValueError('Invalid directory index')
        scopes = _scopes()
        retained = index.pop('scopeEvidence', {})
        if include_scope_evidence:
            index['scopeEvidence'] = {
                root: (value['capturedAt'] // 1000000000, set(value['paths']))
                for root, value in retained.items()
            }
        if scopes:
            index['items'] = _with_scopes(index['items'], scopes)
            index['scopedAt'] = max(value['capturedAt'] for value in scopes.values()) // 1000000000
            if include_scope_evidence:
                index['scopeEvidence'].update({
                    root: (value['capturedAt'] // 1000000000, {row['path'] for row in value['items']})
                    for root, value in scopes.items()
                })
        try:
            changes = _read_changes()
        except (OSError, ValueError, AttributeError):
            return index  # Keep a working daily index even if local edits cannot be read.
        if changes['batches']:
            index['items'] = _merge(index['items'], changes['batches'])
            index['namerUpdatedAt'] = changes.get('updatedAt')
        return index


def record_namer_changes(root, operations, *, mode=None):
    """Record only completed operations, without fetching cloud or TMDb data."""
    if not INDEX_PATH.is_file():
        return
    renames, added = [], set()
    current_root = root
    for op in operations:
        kind, source, target = (op.get(k) for k in ('kind', 'source', 'target'))
        if kind == 'rename_directory' and _record(source) and _record(target) and source != target:
            renames.append([source, target])
            added = {target + path[len(source):] if path == source or path.startswith(source + '/') else path for path in added}
            if source == current_root or current_root.startswith(source + '/'):
                current_root = target + current_root[len(source):]
        elif kind == 'move_file' and isinstance(target, str):
            added.add(str(PurePosixPath(target).parent))
        elif kind == 'create_directory' and _record(target):
            added.add(target)
        elif kind in {'rename_video', 'rename_subtitle'} and mode != 'season_folders_only' and isinstance(target, str):
            if target.startswith(current_root + '/'):
                added.add(current_root)
    batch = {'renames': renames, 'added': sorted(path for path in added if _record(path))}
    _record_batch(batch)


def record_observed_work(path):
    if INDEX_PATH.is_file() and _record(path):
        _record_batch({'renames': [], 'added': [path]})


def _record_batch(batch):
    if not any(batch.values()):
        return
    with _index_lock():
        changes = _read_changes()
        if batch not in changes['batches'][-1:]:
            changes['batches'].append(batch)
        changes['updatedAt'] = int(time.time())
        write_private_json(_changes_path(), changes)


def _publish_base(result):
    with _index_lock():
        changes = _read_changes()
        scopes = _scopes()
        try:
            retained = json.loads(INDEX_PATH.read_text(encoding='utf-8')).get('scopeEvidence', {})
        except (OSError, ValueError, AttributeError):
            retained = {}
        for root, value in list(scopes.items()):
            direct = {row['path'] for row in result['items'] if str(PurePosixPath(row['path']).parent) == root}
            captured = {row['path'] for row in value['items']}
            if direct == captured and captured:
                retained[root] = {'capturedAt': value['capturedAt'], 'paths': sorted(captured)}
                del scopes[root]
        scoped = _with_scopes(result['items'], scopes)
        merged = _merge(scoped, changes['batches'])
        write_private_json(INDEX_PATH, {**result, **({'scopeEvidence': retained} if retained else {})})
        if _scopes() != scopes:
            write_private_json(_scopes_path(), scopes)
        # Drop local records only once the daily snapshot independently agrees.
        if changes['batches'] and merged == scoped:
            write_private_json(_changes_path(), {'batches': [], 'updatedAt': None})
        return merged


def read_zh_titles():
    try:
        payload = json.loads(ZH_TITLE_PATH.read_text(encoding='utf-8'))
        return payload['titles'] if payload.get('version') == 1 and isinstance(payload.get('titles'), dict) else {}
    except (OSError, ValueError, AttributeError):
        return {}


def refresh_zh_titles(rows, client, previous, *, limit=120, seconds=90):
    from .webapp import media_tmdb_id
    now, deadline = int(time.time()), time.monotonic() + seconds
    ids = {(row['kind'], ident) for row in rows
           if row.get('kind') in {'movie', 'tv'} and (ident := media_tmdb_id(row.get('name')))}
    def checked(key):
        row = previous.get(':'.join(key))
        return row['checkedAt'] if isinstance(row, dict) and isinstance(row.get('checkedAt'), int) else 0
    batches = [sorted((key for key in ids if key[0] == kind and checked(key) <= now - 30 * 86400),
                      key=lambda key: (checked(key), int(key[1]))) for kind in ('tv', 'movie')]
    pending = [key for pair in zip_longest(*batches) for key in pair if key is not None]
    updated = dict(previous)
    failures = 0
    for kind, ident in pending[:limit]:
        if time.monotonic() >= deadline or failures >= 3:
            break
        try:
            data = client.details(int(ident), kind, 'zh-CN')
        except (TMDBError, TimeoutError) as error:
            if getattr(error.__cause__, 'code', None) == 404:
                old = updated.get(f'{kind}:{ident}')
                updated[f'{kind}:{ident}'] = {**(old if isinstance(old, dict) else {}), 'checkedAt': now}
            else:
                failures += 1
            continue
        failures = 0
        title = str(data.get('title' if kind == 'movie' else 'name') or '').strip()
        date = str(data.get('release_date' if kind == 'movie' else 'first_air_date') or '')[:4]
        # TMDb can return the original English title when no translation exists.
        chinese = title if any('\u3400' <= ch <= '\u9fff' for ch in title) else ''
        old = updated.get(f'{kind}:{ident}')
        if not chinese and isinstance(old, dict):
            chinese = str(old.get('title') or '')
        updated[f'{kind}:{ident}'] = {'title': chinese, 'year': int(date) if date.isdecimal() else None, 'checkedAt': now}
    return updated


def write_private_json(path, value):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
    temp.chmod(0o600)
    temp.replace(path)


def build_index(state, roots):
    directories = state.get('directories', {})
    rows, seen = {}, set()
    pending = [(str(root['account']), str(root['parent']), root['path'], root['kind']) for root in roots]
    while pending:
        account, parent, path, kind = pending.pop()
        if (account, parent) in seen:
            continue
        seen.add((account, parent))
        folder = directories.get(account + ':' + parent, {})
        for item in folder.get('items', []):
            name = str(item.get('name') or '')
            if not item.get('is_dir') or not item.get('id') or name in {'', '.', '..'} or '/' in name:
                continue
            child = str(PurePosixPath(path) / name)
            rows[child] = {'name': name, 'path': child, 'provider': PurePosixPath(child).parts[1], 'kind': kind,
                           'directoryId':str(item['id']), 'accountId':account, 'parentPath':path}
            pending.append((account, str(item['id']), child, kind))
    return {'version': 1, 'generatedAt': int(time.time()), 'sourceUpdatedAt': state.get('savedAt'),
            'scope': 'cached-directories-only', 'items': sorted(rows.values(), key=lambda row: row['path'])}


def main():
    base = Path('/opt/docker/avecove-namer')
    mappings = json.loads((base / 'secrets/litepan-roots.json').read_text())
    state = json.loads(Path('/opt/banwugan-litepan-bridge/state.json').read_text())
    roots = []
    with sqlite3.connect('file:/opt/docker/litepan/data/litepan.db?mode=ro', uri=True) as db:
        for account, provider, path, parent in db.execute(
                "SELECT t.account_id,a.name,t.path,t.parent_id FROM strm_tasks t JOIN cloud_accounts a ON a.id=t.account_id WHERE t.status='active' AND a.is_active=1"):
            if provider not in {'115', '123', 'Baidu', 'GuangYa'} or provider not in mappings:
                continue
            source, prefix = PurePosixPath(path), PurePosixPath(mappings[provider])
            if not source.is_relative_to(prefix):
                continue
            virtual = PurePosixPath('/') / provider / source.relative_to(prefix)
            if not any(part in {'00影', '00剧', '00漫', '00综艺', '00综'} for part in virtual.parts):
                continue
            roots.append({'account': account, 'parent': parent, 'path': str(virtual),
                          'kind': 'movie' if '00影' in virtual.parts else 'tv'})
    if not roots:
        raise ValueError('No configured directory roots; previous index retained')
    result = build_index(state, roots)
    if not result['items']:
        raise ValueError('Empty source; previous index retained')
    merged = _publish_base(result)
    print('Directory index updated:', len(result['items']))
    token_path = Path(os.getenv('AVECOVE_TMDB_TOKEN_FILE', str(base / 'secrets/tmdb.token')))
    if token_path.is_file():
        token = token_path.read_text(encoding='utf-8').strip()
        if token:
            names = refresh_zh_titles(merged, TMDBClient(token, timeout=8), read_zh_titles())
            write_private_json(ZH_TITLE_PATH, {'version':1, 'titles':names})
            print('Cached Chinese titles:', sum(bool(row.get('title')) for row in names.values() if isinstance(row, dict)))


if __name__ == '__main__':
    main()
