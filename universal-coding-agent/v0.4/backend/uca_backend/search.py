"""Bounded file search helper. Not wired into an HTTP endpoint in Phase 04
unless explicitly requested; usable from CLI or tests.

Usage (library):
    from uca_backend.search import search_files
    results = search_files(project_root, query="needle", max_hits=50)

Bounded: scans at most MAX_SCAN files, returns at most max_hits matches,
skips sensitive paths and symlinks, cap on per-file bytes read.
"""
from __future__ import annotations
from pathlib import Path

from .workspace import (
    WorkspaceError, _validate_root_lexical_and_allowlist, _is_sensitive_part,
    _is_within,
)

MAX_SCAN_FILES = 2000
MAX_HITS = 200
MAX_FILE_BYTES = 65536
BINARY_EXT_SKIP = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".zip", ".gz",
    ".tar", ".tgz", ".bin", ".exe", ".so", ".dylib", ".wasm", ".woff",
    ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".mov", ".wav",
}


def search_files(
    project_root: Path,
    query: str,
    *,
    max_hits: int = MAX_HITS,
    max_scan: int = MAX_SCAN_FILES,
    rel_root: str = "",
) -> list[dict]:
    """Case-insensitive substring search. Returns list of
    {"path": rel_path, "line": lineno, "text": line}. Bounded."""
    if not query:
        raise ValueError("query must be non-empty")
    root = _validate_root_lexical_and_allowlist(project_root)
    if rel_root in {"", "."}:
        start = root
    else:
        from .workspace import resolve_dir_in_workspace
        start = resolve_dir_in_workspace(root, rel_root)
    if not start.is_dir():
        raise ValueError("rel_root is not a directory")

    q = query.lower()
    hits: list[dict] = []
    scanned = 0

    stack = [start]
    while stack:
        cur = stack.pop()
        try:
            entries = sorted(cur.iterdir(), key=lambda p: p.name)
        except OSError:
            continue
        for entry in entries:
            try:
                if entry.is_symlink():
                    continue
            except OSError:
                continue
            rel = str(entry.relative_to(root))
            if any(_is_sensitive_part(p) for p in Path(rel).parts):
                continue
            try:
                real = entry.resolve()
            except OSError:
                continue
            if not _is_within(root, real):
                continue
            if real.is_dir():
                stack.append(real)
                continue
            scanned += 1
            if scanned > max_scan:
                return hits
            if real.suffix.lower() in BINARY_EXT_SKIP:
                continue
            try:
                with real.open("rb") as f:
                    data = f.read(MAX_FILE_BYTES)
            except OSError:
                continue
            if b"\x00" in data[:512]:
                continue
            text = data.decode("utf-8", errors="replace")
            for lineno, line in enumerate(text.splitlines(), start=1):
                if q in line.lower():
                    hits.append({"path": rel, "line": lineno,
                                 "text": line[:200]})
                    if len(hits) >= max_hits:
                        return hits
    return hits
