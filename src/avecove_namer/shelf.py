"""Persistent quick access to saved television series; no cloud mutations."""
import json
from pathlib import Path
import threading
import time
from datetime import date, datetime, timedelta, timezone


WATCH_TIMEZONE = timezone(timedelta(hours=8))
WATCH_CHOICES = ('dropped', 'watching', 'queued', 'watched')


def watch_choice(row):
    stored = row.get('watchState')
    return stored if stored in (*WATCH_CHOICES, '') else next((key for key in WATCH_CHOICES if row.get(key)), '')


def select_watch_state(row, action, enabled):
    current = watch_choice(row)
    if enabled or current == action:
        current = action if enabled else ''
        row['watchState'] = current
        for key in ('dropped', 'watching', 'queued'):
            row[key] = key == current


def watch_date(value=None):
    today = datetime.now(WATCH_TIMEZONE).date()
    if value is None:
        return today
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError('观看日期请使用 YYYY-MM-DD')
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise ValueError('观看日期无效') from None
    if parsed.isoformat() != value or parsed > today or parsed.year < 1900:
        raise ValueError('观看日期须在 1900 年至今天之间')
    return parsed


def completion_record(payload, previous):
    day = watch_date(payload.get('watchedDate', previous.get('watchedDate')))
    stars = payload.get('personalStars', previous.get('personalStars'))
    if stars is not None and (type(stars) is not int or not 1 <= stars <= 5):
        raise ValueError('个人评分须为 1 至 5 星，或留空')
    return {'watchedDate': day.isoformat(),
            'watchedAt': int(datetime.combine(day, datetime.min.time(), WATCH_TIMEZONE).timestamp()),
            'watchedRecordedAt': int(time.time()), 'personalStars': stars}


def watch_timeline(rows):
    records = []
    for row in rows:
        if row.get('watched'):
            records.append({**row, 'completedSeason': None})
        for season, record in row.get('seasonCompletions', {}).items():
            records.append({**row, **record, 'completedSeason': int(season)})
    return sorted(records, key=lambda row: (-row.get('watchedAt', 0), -row.get('watchedRecordedAt', 0), row['id']))


class SeriesShelf:
    def __init__(self, path: Path, metadata_loader=None):
        self.path = path
        self.lock = threading.Lock()
        self.metadata_loader = metadata_loader
        self.enriching = False

    def write(self, rows):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix('.tmp')
        temporary.write_text(json.dumps(rows, ensure_ascii=False), encoding='utf-8')
        temporary.chmod(0o600)
        temporary.replace(self.path)

    @staticmethod
    def needs_metadata(row, now):
        return row.get('artworkRetryAt', 0) <= now and (
            row.get('artworkVersion') != 4 or not isinstance(row.get('networks'), list)
            or row.get('artworkUpdatedAt', 0) < now - 86400)

    def enrich(self):
        """Bounded background metadata fetch, never hold the shelf lock over HTTP."""
        try:
            with self.lock:
                now = time.time()
                pending = [row['id'] for row in self.read().values()
                           if self.needs_metadata(row, now)][:20]
            for ident in pending:
                try:
                    metadata = self.metadata_loader(int(ident))
                except Exception:
                    metadata = None
                with self.lock:
                    current = self.read()
                    if ident not in current:
                        continue
                    if metadata is not None:
                        current[ident].update(metadata)
                        current[ident]['artworkUpdatedAt'] = int(time.time())
                        current[ident]['artworkVersion'] = 4
                        current[ident].pop('artworkRetryAt', None)
                    else:
                        current[ident]['artworkRetryAt'] = int(time.time()) + 300
                    self.write(current)
        finally:
            with self.lock:
                self.enriching = False

    def read(self):
        if not self.path.is_file():
            return {}
        return json.loads(self.path.read_text(encoding='utf-8'))

    def add_missing(self, members, state):
        if state not in ('queued','watching'):
            raise ValueError('请选择在看或待看')
        added = 0
        with self.lock:
            rows = self.read()
            for work in members:
                if work.get('kind') != 'tv':
                    continue
                ident = str(work['id'])
                if ident in rows or not ident.isascii() or not ident.isdecimal() or not 0 < int(ident) < 100000000:
                    continue
                row = {'id':ident, 'title':str(work.get('title') or 'TMDb '+ident)[:250],
                       'favorite':False,'updatedAt':int(time.time())}
                select_watch_state(row, state, True)
                rows[ident] = row
                added += 1
            if added:
                self.write(rows)
        return {**self.request(), 'added':added}

    def request(self, payload=None):
        with self.lock:
            rows = self.read()
            if payload is not None:
                ident = str(payload.get('id', ''))
                if not ident.isdecimal() or not 0 < int(ident) < 100000000:
                    raise ValueError('无效的 TMDb 剧集编号')
                action = payload.get('action')
                if action not in ('episodeFavorite', 'favorite', 'queued', 'watching', 'progress', 'watched', 'dropped', 'delete', 'archive', 'restore'):
                    raise ValueError('不支持的收藏操作')
                row = dict(rows.get(ident, {'id': ident, 'favorite': False, 'watching': False}))
                if action == 'episodeFavorite':
                    season, episode = payload.get('season'), payload.get('episode')
                    if type(season) is not int or type(episode) is not int or not 0 <= season <= 999 or not 1 <= episode <= 9999:
                        raise ValueError('收藏单集的季集号无效')
                    if type(payload.get('enabled')) is not bool:
                        raise ValueError('状态必须为布尔值')
                    key = f'S{season:02d}E{episode:02d}'
                    favorites = dict(row.get('episodeFavorites', {}))
                    if payload['enabled']:
                        favorites[key] = {'season':season, 'episode':episode, 'name':str(payload.get('name') or '')[:250], 'savedAt':int(time.time())}
                        if not row.get('title'):
                            row['title'] = str(payload.get('title') or '')[:250]
                    else:
                        favorites.pop(key, None)
                    row['episodeFavorites'] = favorites
                elif action in ('delete', 'archive'):
                    if payload.get('confirm') is not True:
                        raise ValueError('请确认归档剧集')
                    if ident in rows:
                        row['shelfHidden'] = True
                elif action == 'restore':
                    row.pop('shelfHidden', None)
                    row['shelfRestored'] = True
                elif action == 'progress':
                    values = (payload.get('season'), payload.get('episode'))
                    if any(isinstance(value, bool) or not str(value).isascii() or not str(value).isdecimal() for value in values):
                        raise ValueError('季集号请填写整数')
                    season, episode = map(int, values)
                    if not 0 <= season <= 999 or not 1 <= episode <= 9999:
                        raise ValueError('季集号无效')
                    title = str(payload.get('title') or '').strip()[:250]
                    if ident in rows or title:
                        row.update(season=season, episode=episode)
                        if title and not row.get('title'):
                            row['title'] = title
                        if payload.get('lookupOnly') is not True and (row.get('queued') or title):
                            select_watch_state(row, 'watching', True)
                            row['shelfRestored'] = True
                            row.pop('shelfHidden',None)
                elif action == 'dropped':
                    enabled = payload.get('enabled')
                    if type(enabled) is not bool:
                        raise ValueError('状态必须为布尔值')
                    select_watch_state(row, action, enabled)
                    if enabled:
                        row.pop('shelfHidden', None)
                        if 'season' in row:
                            row['keepProgressAfterDrop'] = True
                    elif ident in rows:
                        row['shelfRestored'] = True
                    if title := str(payload.get('title') or '').strip()[:250]:
                        row['title'] = title
                else:
                    if not isinstance(payload.get('enabled'), bool):
                        raise ValueError('状态必须为布尔值')
                    season = payload.get('seasonNumber') if action == 'watched' else None
                    if season is not None:
                        if type(season) is not int or not 0 <= season <= 9999:
                            raise ValueError('观看记录的季号无效')
                        key = str(season)
                        seasons = dict(row.get('seasonCompletions', {}))
                        if payload['enabled']:
                            seasons[key] = completion_record(payload, seasons.get(key, {}))
                        else:
                            seasons.pop(key, None)
                        if seasons:
                            row['seasonCompletions'] = seasons
                        else:
                            row.pop('seasonCompletions', None)
                    elif action == 'watched':
                        if not payload['enabled'] or not row.get('watched') or payload.get('selectState') is True:
                            select_watch_state(row, action, payload['enabled'])
                        row['watched'] = payload['enabled']
                        if payload['enabled']:
                            row.update(completion_record(payload, row))
                            row.pop('shelfRestored', None)
                        else:
                            for key in ('watchedDate', 'watchedAt', 'watchedRecordedAt', 'personalStars'):
                                row.pop(key, None)
                    else:
                        if action in WATCH_CHOICES:
                            select_watch_state(row, action, payload['enabled'])
                        else:
                            row[action] = payload['enabled']
                        if payload['enabled']:
                            row.pop('shelfHidden', None)
                            row['shelfRestored'] = True
                    title = str(payload.get('title', '')).strip()[:250]
                    if title:
                        row['title'] = title
                if any(row.get(key) for key in ('favorite','queued','watching','watched','dropped','seasonCompletions','episodeFavorites')) or (
                        row.get('keepProgressAfterDrop') and 'season' in row):
                    row['updatedAt'] = int(time.time())
                    rows[ident] = row
                else:
                    rows.pop(ident, None)
                self.write(rows)
            now = time.time()
            if self.metadata_loader and not self.enriching and any(self.needs_metadata(row, now) for row in rows.values()):
                self.enriching = True
                threading.Thread(target=self.enrich, daemon=True).start()
            return {'items': sorted(rows.values(), key=lambda row: (-row.get('updatedAt', 0), row['id'])),
                    'timeline': watch_timeline(rows.values()),
                    'artwork_pending': self.enriching}
