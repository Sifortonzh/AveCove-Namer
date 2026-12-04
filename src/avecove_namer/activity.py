"""Bounded read-only media availability checks for the intake feed."""
from pathlib import PurePosixPath
import time

from .backends import BackendError
from .naming import VIDEO_EXTENSIONS, SUBTITLE_EXTENSIONS

MEDIA = VIDEO_EXTENSIONS | {'.rmvb', '.mpg', '.mpeg'}
SIDECARS = SUBTITLE_EXTENSIONS | {'.jpg', '.jpeg', '.png', '.webp', '.nfo', '.xml', '.txt', '.md', '.json'}


def inspect_work(backend, path, *, max_directories=5):
    """Only return missing after an authoritative absence or complete empty tree."""
    try:
        rows = backend.work_snapshot(path)
    except BackendError as exc:
        if not str(exc).startswith('LitePan directory not found:'):
            raise
        work = PurePosixPath(path)
        parent = backend.work_snapshot(str(work.parent))
        return None if any(row['name'] == work.name for row in parent) else 'missing'
    remaining = [(path, rows)]
    visited = 1
    deadline = time.monotonic() + 12
    while remaining:
        current, items = remaining.pop()
        dirs = []
        unknown = False
        for row in items:
            name = row['name']
            if not isinstance(name, str) or name in {'', '.', '..'} or '/' in name:
                return None
            if row['is_dir']:
                dirs.append(str(PurePosixPath(current) / name))
                continue
            suffix = PurePosixPath(name).suffix.lower()
            if suffix in MEDIA:
                return 'present'
            if suffix not in SIDECARS and name not in {'.DS_Store', 'desktop.ini'}:
                unknown = True
        if unknown:
            return None
        for child in dirs:
            if visited >= max_directories or time.monotonic() >= deadline:
                return None
            remaining.append((child, backend.work_snapshot(child)))
            visited += 1
    return 'missing'
