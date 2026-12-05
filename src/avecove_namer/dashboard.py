"""Read-only home summary and the bounded local history of confirmed Namer work."""
import json
from pathlib import Path, PurePosixPath
import re
import unicodedata
from threading import Lock
import time

from . import directory_index as index
from .drivemby_refresh import STATE, contains, publish_json
from .tmdb import TMDBClient, TMDBError, ranked_images

RECEIPTS = STATE / 'ledger.json'
HISTORY_LIMIT = 180
IMAGE = re.compile(r'/[A-Za-z0-9_-]+\.(?:jpg|png|webp)')
_artwork_lock = Lock()
_artwork = {}


def _history_path():
    return index.INDEX_PATH.with_name('namer-intake-activity.json')


def availability_path():
    return index.INDEX_PATH.with_name('namer-intake-availability.json')


def _read(path):
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def mark_arrival_completion(rows):
    """Use actual rename receipts, not acknowledgements or queue selections."""
    newest = {}
    for record in _read(_history_path()).get('items', []):
        for path in (record.get('path'), record.get('previousPath')):
            if path and record.get('renamedAt', 0) >= newest.get(path, {}).get('renamedAt', 0):
                newest[path] = record
    result = []
    for row in rows:
        receipt = newest.get(row.get('path'), {})
        arrived = row.get('receivedAt') or row.get('detectedAt') or 0
        complete = arrived and receipt.get('renamedAt', 0) >= arrived and not receipt.get('partial')
        result.append({**row, **({'completedAt': receipt['renamedAt']} if complete else {})})
    return result


def record_renames(root, operations, mode=None, *, partial=False):
    if not operations or not index.INDEX_PATH.is_file():
        return
    dirs, files = {}, []
    for op in operations:
        kind, source, target = (op.get(key) for key in ('kind', 'source', 'target'))
        if kind == 'rename_directory' and isinstance(source, str) and isinstance(target, str):
            dirs[source] = target
        elif kind in {'rename_video', 'rename_subtitle', 'move_file'} and isinstance(target, str):
            files.append((kind, target))
    from .webapp import media_tmdb_id
    # Avoid claiming an empty placeholder, category, or a season folder represents a separate work.
    works = {new: old for old, new in dirs.items() if index._record(new) and
             (new == dirs.get(root) or media_tmdb_id(PurePosixPath(new).name))}
    if mode == 'season_folders_only':
        for new in dirs.values():
            work = str(PurePosixPath(new).parent)
            if re.fullmatch(r'Season \d+', PurePosixPath(new).name):
                works.setdefault(work, work)
    for kind, path in files:
        if kind == 'move_file':
            work = str(PurePosixPath(path).parent)
            if media_tmdb_id(PurePosixPath(work).name):
                works.setdefault(work, work)
        elif mode != 'season_folders_only' and not any(contains(old, path) or contains(new, path) for new, old in works.items()):
            candidate = next((str(parent) for parent in PurePosixPath(path).parents
                              if media_tmdb_id(parent.name) and contains(root, parent)), root)
            works.setdefault(dirs.get(candidate, candidate), candidate)
    rows = [{**row, 'previousPath': previous, 'renamedAt': int(time.time()), 'partial': partial}
            for path, previous in works.items() if (row := index._record(path))]
    if not rows:
        return
    with index._index_lock():
        previous_rows = _read(_history_path()).get('items', [])
        replaced = {row[key] for row in rows for key in ('path', 'previousPath')}
        merged = rows + [row for row in previous_rows if row.get('path') not in replaced]
        publish_json(_history_path(), {'items': merged[:HISTORY_LIMIT]})


def _title_and_year(value):
    title = re.sub(r'\s*\{\s*tmdb(?:id)?\s*=\s*\d+\s*\}\s*$', '', str(value or ''), flags=re.I).strip()
    suffix = re.search(r'\s*[（(]((?:19|20)\d{2})[）)]$', title)
    return (title[:suffix.start()].strip() if suffix else title)[:240], suffix[1] if suffix else ''


def _path_art(value):
    return value if isinstance(value, str) and IMAGE.fullmatch(value) else ''


def dashboard(bridge_file, shelf_file, movie_file=None, *, activity_query='', include_candidates=False):
    from .webapp import media_tmdb_id
    source = _read(bridge_file)
    ack = _read(bridge_file.with_name('namer-change-ack.json'))
    history = _read(_history_path()).get('items', [])
    try:
        snapshot = index.read_index(include_scope_evidence=True)
    except (OSError, ValueError, AttributeError):
        snapshot = {}
    paths = {row['path'] for row in snapshot.get('items', [])}
    scope_evidence = snapshot.get('scopeEvidence', {})
    availability = _read(availability_path())
    chinese = index.read_zh_titles()
    receipts = _read(RECEIPTS).get('outcomes', {})
    recent = {}
    renamed_by_path = {key: row for row in history for key in (row['path'], row['previousPath'])}
    for ident, event in source.get('events', {}).items():
        row = index._record(event.get('path'))
        if not row:
            continue
        completed = renamed_by_path.get(row['path'])
        detected = int(event.get('detectedAt') or 0)
        if completed and completed['renamedAt'] >= detected:
            row = {**row, **completed}
        pending = bool(row.get('partial')) or (ack.get(ident) != event.get('signature') and not row.get('renamedAt'))
        known = recent.get(row['path'], {})
        if detected >= known.get('detectedAt', 0):
            recent[row['path']] = {**row, 'detectedAt': detected, 'pending': pending,
                                   'fileCount': event.get('fileCount')}
    for row in history:
        recent.setdefault(row['path'], {**row, 'pending': bool(row.get('partial'))})

    def updated(row):
        return max(row.get('renamedAt', 0), row.get('detectedAt', 0))

    def available(row):
        checked = availability.get(row['path'], {})
        if checked.get('status') == 'missing' and checked.get('forEventAt') == updated(row):
            return False
        # Absence in the daily cache is not evidence: only a newer, successfully
        # reconciled listing of the work's direct parent can hide that event.
        parent = str(PurePosixPath(row['path']).parent)
        observed, children = scope_evidence.get(parent, (0, ()))
        return observed <= updated(row) or row['path'] in children

    all_rows = sorted(recent.values(), key=lambda row: (-updated(row), row['path']))
    rows = [row for row in all_rows if available(row)]
    def status(row):
        at = updated(row)
        work = PurePosixPath(row['path'])
        possible = [item for path in (work, *work.parents)
                    if (item := receipts.get(str(path))) and item.get('at', 0) >= at]
        latest = max(possible, key=lambda item: item['at'], default={})
        title, year = _title_and_year(row['name'])
        ident = media_tmdb_id(row['name'])
        alias = chinese.get(f"{row['kind']}:{ident}")
        return {**{key: value for key, value in row.items() if key != 'previousPath'},
                'name': title, 'year': year, 'tmdbId': ident,
                **({'chineseName': alias['title']} if isinstance(alias, dict) and alias.get('title') else {}),
                'indexed': row['path'] in paths, 'notification': latest.get('status'), 'updatedAt': at}

    def matches(row):
        normalize = lambda value: unicodedata.normalize('NFKC', str(value or '')).casefold()
        label = {'115': '115网盘', '123': '123云盘', 'GuangYa': '光鸭 GuangYa', 'Baidu': '百度 Baidu'}
        text = normalize(' '.join(str(row.get(name) or '') for name in ('name','path','tmdbId','chineseName','year')) +
                         ' ' + label.get(row['provider'], row['provider']))
        return all(word in text for word in normalize(activity_query).split())

    activity = [status(row) for row in rows[:65]]
    shelf = _read(shelf_file)
    saved = sorted((row for row in shelf.values() if isinstance(row, dict) and row.get('watching')
                    and not row.get('shelfHidden')), key=lambda row: -row.get('updatedAt', 0))
    featured = {}
    def add_feature(kind, ident, name, reason, row=None, saved_row=None):
        if not ident or not re.fullmatch(r'[1-9][0-9]{0,8}', str(ident)):
            return
        key = (kind, str(ident))
        cached = saved_row or (shelf.get(str(ident)) if kind == 'tv' else {}) or {}
        if key in featured:
            if row:
                featured[key]['activity'] = row
            return
        if len(featured) >= 5:
            return
        featured[key] = {'kind': kind, 'id': str(ident), 'title': name, 'reason': reason,
                         'originalTitle': cached.get('originalTitle') or name, 'year': cached.get('year') or (row or {}).get('year') or '',
                         'backdrop': _path_art(cached.get('backdropPath')), 'poster': _path_art(cached.get('posterPath')),
                         'logo': _path_art(cached.get('logoPath')), 'activity': row}
    for row in activity[:3]:
        add_feature(row['kind'], row['tmdbId'], row['name'], '最近整理' if row.get('renamedAt') else '网盘更新', row=row)
    for item in saved[:3]:
        add_feature('tv', item.get('id'), item.get('translatedTitle') or item.get('title') or item.get('originalTitle'),
                    '正在追看', saved_row=item)
    for row in activity[3:]:
        add_feature(row['kind'], row['tmdbId'], row['name'], '最近整理' if row.get('renamedAt') else '网盘更新', row=row)
    pending = [row for row in rows if row.get('pending')]
    movies = list(_read(movie_file).values()) if movie_file else []
    favorites = [
        {'kind': item.get('kind','tv'), 'id': str(item['id']), 'title': item.get('translatedTitle') or item.get('originalTitle') or item.get('title') or f"TMDb {item['id']}",
         'originalTitle': item.get('originalTitle'), 'year': item.get('year'), 'poster': _path_art(item.get('posterPath'))}
        for item in sorted((row for row in [*shelf.values(), *movies] if isinstance(row, dict) and row.get('id') and row.get('favorite')),
                           key=lambda row: -row.get('updatedAt', 0))[:6]]
    result = {'featured': list(featured.values()), 'activity': activity, 'pending': len(pending), 'favorites': favorites,
              'pendingActivity': [status(row) for row in pending[:60]],
              'indexedAt': snapshot.get('generatedAt'), 'bridgeReady': bool(source), 'bridgeAt': source.get('updatedAt')}
    if include_candidates:
        candidates = [row for raw in all_rows if matches(row := status(raw))]
        visible_paths = {row['path'] for row in rows}
        result['activityCandidates'] = candidates
        result['filteredActivity'] = [row for row in candidates if row['path'] in visible_paths]
    return result


def artwork(credential, kind, ident):
    key = (kind, ident)
    now = time.monotonic()
    with _artwork_lock:
        cached = _artwork.get(key)
        if cached and cached[0] > now:
            return cached[1]
        try:
            data = TMDBClient(credential, timeout=5)._get(f'/{kind}/{ident}', {'append_to_response': 'images'})
            name = 'name' if kind == 'tv' else 'title'
            images = data.get('images') or {}
            language = data.get('original_language')
            def original_image(group):
                rows = ranked_images([row for row in images.get(group) or []
                                      if language and row.get('iso_639_1') == language and _path_art(row.get('file_path'))], limit=1)
                return rows[0]['file_path'] if rows else ''
            result = {'originalTitle': str(data.get('original_' + name) or '')[:240],
                      'year': str(data.get('first_air_date' if kind == 'tv' else 'release_date') or '')[:4],
                      'backdrop': _path_art(data.get('backdrop_path')), 'poster': original_image('posters'),
                      'logo': original_image('logos')}
            ttl = 21600
        except (TMDBError, OSError):
            result, ttl = (cached[1] if cached else {}), 180
        if len(_artwork) >= 80:
            _artwork.pop(next(iter(_artwork)))
        _artwork[key] = (time.monotonic() + ttl, result)
        return result
