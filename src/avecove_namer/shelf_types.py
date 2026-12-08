"""Local presentation state for movies and collections; no cloud operations."""
import re
import time
import uuid

from .dashboard import _path_art
from .shelf import WATCH_CHOICES, select_watch_state, watch_date

ID = re.compile(r'[1-9][0-9]{0,8}')
COLLECTION_MEMBER_LIMIT = 300
STATES = {'favorite','queued','watching','watched','dropped','archive','restore'}


def media_id(value):
    ident = str(value or '')
    if not ID.fullmatch(ident):
        raise ValueError('请输入有效的 TMDb 编号')
    return ident


def set_shelf_state(row, action, enabled):
    if action not in STATES or type(enabled) is not bool:
        raise ValueError('观看状态无效')
    if action in {'archive','restore'}:
        row['shelfHidden'] = action == 'archive'
    else:
        if action in WATCH_CHOICES:
            select_watch_state(row, action, enabled)
        if action in {'favorite','watched'}:
            row[action] = enabled
        if enabled and action != 'watched':
            row.pop('shelfHidden',None)
        if action == 'watched':
            if enabled:
                row['watchedDate'] = row.get('watchedDate') or watch_date().isoformat()
            else:
                row.pop('watchedDate',None)
    row['updatedAt'] = int(time.time())


def movie_state(rows, payload):
    ident = media_id(payload.get('id'))
    action = payload.get('action','favorite')
    old = rows.get(ident,{})
    row = {**old, 'id':ident, 'kind':'movie',
           'title':str(payload.get('title') or old.get('title') or 'TMDb ' + ident)[:240],
           'originalTitle':str(payload.get('originalTitle') or old.get('originalTitle') or '')[:240],
           'year':str(payload.get('year') or old.get('year') or '')[:4],
           'posterPath':_path_art(payload.get('posterPath') or old.get('posterPath')),
           'backdropPath':_path_art(payload.get('backdropPath') or old.get('backdropPath'))}
    set_shelf_state(row, action, payload.get('enabled'))
    if any(row.get(flag) for flag in ('favorite','queued','watching','watched','dropped','shelfHidden')):
        if len(rows)>=1000 and ident not in rows:
            raise ValueError('电影列表已满')
        rows[ident] = row
    else:
        rows.pop(ident,None)


def member(kind, item):
    if kind not in {'movie','tv'}:
        raise ValueError('合集仅支持电影和剧集')
    ident = media_id(item.get('id'))
    stamp = str(item.get('release_date' if kind == 'movie' else 'first_air_date') or '')
    rating = item.get('vote_average')
    return {'id':ident,'kind':kind,'title':str(item.get('title' if kind=='movie' else 'name') or f'TMDb {ident}')[:240],
            'originalTitle':str(item.get('original_title' if kind=='movie' else 'original_name') or '')[:240],
            'year':stamp[:4],'date':stamp[:10],
            'rating': rating if type(rating) in (int,float) and 0 < rating <= 10 else None,
            'posterPath':_path_art(item.get('poster_path')),'backdropPath':_path_art(item.get('backdrop_path'))}


def official_summary(item):
    ident = media_id(item.get('id'))
    return {'id':'tmdb:'+ident,'tmdbId':ident,'kind':'collection','source':'tmdb',
            'title':str(item.get('name') or 'TMDb '+ident)[:240],
            'overview':str(item.get('overview') or '')[:2000],
            'posterPath':_path_art(item.get('poster_path')),'backdropPath':_path_art(item.get('backdrop_path'))}


def official_collection(item):
    row = official_summary(item)
    unique = {}
    for part in item.get('parts',[])[:200]:
        if not isinstance(part,dict) or not ID.fullmatch(str(part.get('id') or '')) or part.get('adult') is True:
            continue
        work = member('movie',part)
        unique[work['id']] = work
    row['members'] = sorted(unique.values(),key=lambda work:(work['date'] or '9999',int(work['id'])))
    return row


def add_to_collections(rows, payload, prepared):
    ids = payload.get('ids')
    if not isinstance(ids, list) or not 1 <= len(ids) <= 300 or any(
        not isinstance(ident, str) or not 1 <= len(ident) <= 128 for ident in ids
    ):
        raise ValueError('请选择要加入的自定义合集')
    targets = []
    key = (prepared['kind'], prepared['id'])
    for ident in dict.fromkeys(ids):
        row = rows.get(ident)
        if row is None or row.get('source') != 'custom' or row.get('shelfHidden'):
            raise ValueError('所选合集已不可编辑，请刷新后重试')
        if any((item['kind'], item['id']) == key for item in row['members']):
            continue
        if len(row['members']) >= COLLECTION_MEMBER_LIMIT:
            raise ValueError(f'「{row["title"]}」成员已达上限，本次未加入任何合集')
        targets.append(row)
    stamp = int(time.time())
    for row in targets:
        row['members'].append(dict(prepared))
        row['updatedAt'] = stamp
    return len(targets)


def collection_edit(rows, payload, prepared=None):
    action = payload.get('action')
    ident = str(payload.get('id') or '')
    if action in {'import','create','importSheet'}:
        if action == 'import':
            ident = prepared['id']
            if ident in rows:
                return ident  # Import cannot reset existing states or dates.
            row = prepared
        else:
            ident = 'custom:'+uuid.uuid4().hex
            members = prepared if action == 'importSheet' else [prepared] if prepared else []
            row = {'id':ident,'kind':'collection','source':'custom','members':members}
        if len(rows)>=300:
            raise ValueError('合集数量已达上限')
        if action != 'import':
            row['title'] = collection_title(payload)
        if action == 'importSheet':
            existing = next((item for item in rows.values() if item.get('source') == 'custom'
                             and item.get('title') == row['title'] and item.get('members') == row['members']),None)
            if existing:
                return existing['id']
        row['updatedAt'] = int(time.time())
        rows[ident] = row
        return ident
    row = rows.get(ident)
    if row is None:
        raise ValueError('合集不存在，请刷新')
    if action in {'rename','add','remove'}:
        if row['source'] != 'custom':
            raise ValueError('TMDb 官方合集的成员由 TMDb 管理')
        if action == 'rename':
            row['title'] = collection_title(payload)
        if action == 'add':
            same = lambda work: work['id']==prepared['id'] and work['kind']==prepared['kind']
            if not any(same(work) for work in row['members']):
                if len(row['members'])>=COLLECTION_MEMBER_LIMIT:
                    raise ValueError('合集成员已达上限')
                row['members'].append(prepared)
        if action == 'remove':
            item_id, kind = media_id(payload.get('mediaId')), payload.get('kind')
            row['members'] = [work for work in row['members'] if (work['kind'],work['id']) != (kind,item_id)]
        row['updatedAt'] = int(time.time())
    else:
        set_shelf_state(row,action,payload.get('enabled'))
    return ident


def collection_title(payload):
    title = str(payload.get('title') or '').strip()
    if not title or len(title)>120:
        raise ValueError('请输入 1–120 字的合集名称')
    return title
