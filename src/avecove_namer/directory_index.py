"""Local directory index plus a bounded, independent TMDb Chinese-name cache."""
import json
from itertools import zip_longest
import os
from pathlib import Path, PurePosixPath
import sqlite3
import time
from .tmdb import TMDBClient, TMDBError

INDEX_PATH = Path(os.getenv('AVECOVE_DIRECTORY_INDEX', '/opt/docker/avecove-namer/directory-index.json'))
ZH_TITLE_PATH = Path(os.getenv('AVECOVE_TMDB_ZH_CACHE', str(INDEX_PATH.with_name('tmdb-zh-names.json'))))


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
            rows[child] = {'name': name, 'path': child, 'provider': PurePosixPath(child).parts[1], 'kind': kind}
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
    write_private_json(INDEX_PATH, result)
    print('Directory index updated:', len(result['items']))
    token_path = Path(os.getenv('AVECOVE_TMDB_TOKEN_FILE', str(base / 'secrets/tmdb.token')))
    if token_path.is_file():
        token = token_path.read_text(encoding='utf-8').strip()
        if token:
            names = refresh_zh_titles(result['items'], TMDBClient(token, timeout=8), read_zh_titles())
            write_private_json(ZH_TITLE_PATH, {'version':1, 'titles':names})
            print('Cached Chinese titles:', sum(bool(row.get('title')) for row in names.values() if isinstance(row, dict)))


if __name__ == '__main__':
    main()
