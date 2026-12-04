"""Read-only comparison of explicit filename and directory labels."""
import json
from pathlib import PurePosixPath
import re

from .naming import VIDEO_EXTENSIONS

FIELDS = {
    'resolution': [(r'2160p|4k', '2160p'), (r'1080p', '1080p'), (r'1080i', '1080i'),
                   (r'720p', '720p'), (r'576p', '576p'), (r'480p', '480p')],
    'source': [(r'remux', 'REMUX'), (r'blu[ ._-]*ray|bdrip|brrip', 'BluRay'),
               (r'web[ ._-]*dl', 'WEB-DL'), (r'web[ ._-]*rip', 'WEBRip'),
               (r'hdtv', 'HDTV'), (r'dvd(?:rip|5|9)?', 'DVD')],
    'hdr': [(r'dolby[ ._-]*vision|dv', 'Dolby Vision'), (r'hdr10\+', 'HDR10+'),
            (r'hdr10(?!\+)', 'HDR10'), (r'hdr(?!10)', 'HDR'), (r'sdr', 'SDR')],
    'video': [(r'h[ ._-]?265|hevc|x265', 'H.265'), (r'h[ ._-]?264|avc|x264', 'H.264'), (r'av1', 'AV1')],
    'audio': [(r'true[ ._-]*hd', 'TrueHD'), (r'atmos', 'Atmos'), (r'dts[ ._-]*hd', 'DTS-HD'),
              (r'dts(?![ ._-]*hd)', 'DTS'), (r'ddp(?=\d)|ddp|e[ ._-]*ac[ ._-]?3', 'DD+'),
              (r'aac', 'AAC'), (r'flac', 'FLAC'), (r'opus', 'Opus')],
}
LANGUAGES = ['国语', '普通话', '粤语', '英语', '日语', '韩语', '双语', '多音轨']
SUBTITLE_HINTS = ['衣柜字幕组', '人人影视', 'YYeTs', 'FIX字幕侠', '简英', '繁英', '中英双语', '外挂字幕']
RESOLUTION = {'2160p': 6, '1080p': 5, '1080i': 4, '720p': 3, '576p': 2, '480p': 1}
SOURCE = {'REMUX': 7, 'BluRay': 6, 'WEB-DL': 5, 'WEBRip': 4, 'HDTV': 3, 'DVD': 2}


def _video_labels(items):
    return [row['name'] for row in items if not row.get('is_dir')
            and PurePosixPath(str(row.get('name') or '')).suffix.lower() in VIDEO_EXTENSIONS]


def compare_versions(matches, state_file):
    try:
        with state_file.open(encoding='utf-8') as source:
            cached = json.load(source).get('directories', {})
    except (OSError, ValueError, AttributeError):
        cached = {}
    versions = []
    for row in matches[:8]:
        account, ident = row.get('accountId'), row.get('directoryId')
        node = cached.get(f'{account}:{ident}', {}) if account and ident else {}
        children = node.get('items', [])
        sample = _video_labels(children)
        sampled = set()
        for child in children:
            if len(sampled) >= 3 or len(sample) >= 30:
                break
            season = str(child.get('name') or '')
            if (child.get('is_dir') and child.get('id') and re.match(r'(?i)^(?:season[ ._-]*\d|s\d|第\s*\d+\s*季)', season)):
                sampled.add(season)
                files = cached.get(f'{account}:{child["id"]}', {}).get('items', [])
                sample.extend(_video_labels(files)[:10])
        sample = sample[:30]
        name = row['name']
        labels = ' '.join([name, *sample])
        facts = {}
        for field, options in FIELDS.items():
            facts[field] = [label for pattern, label in options
                            if re.search(r'(?i)(?<![a-z0-9])(?:' + pattern + r')(?![a-z])', labels)]
        facts['language'] = [hint for hint in LANGUAGES if hint in labels]
        facts['subtitles'] = [hint for hint in SUBTITLE_HINTS if hint.casefold() in labels.casefold()]
        facts['subtitles'] = list(dict.fromkeys('人人影视 · YYeTs' if hint in {'人人影视', 'YYeTs'} else hint
                                               for hint in facts['subtitles']))
        # BluRay describes the medium as well as the release; REMUX is more specific.
        if facts['source'] == ['REMUX', 'BluRay']:
            facts['source'] = ['REMUX']
        versions.append({'name': name, 'path': row['path'], 'provider': row['provider'],
                         'evidence': 'folder_and_cached_sample' if sample else 'folder_only',
                         'sampleCount': len(sample), **facts})
    preferred = None
    # Compare only clearly labelled versions. This says nothing about completeness.
    if len(versions) > 1 and all(len(v['resolution']) == len(v['source']) == 1 for v in versions):
        ranks = [(RESOLUTION[v['resolution'][0]], SOURCE[v['source'][0]]) for v in versions]
        if ranks.count(max(ranks)) == 1:
            preferred = versions[ranks.index(max(ranks))]['path']
    return {'versions': versions, 'preferred': preferred, 'truncated': len(matches) > len(versions)}
