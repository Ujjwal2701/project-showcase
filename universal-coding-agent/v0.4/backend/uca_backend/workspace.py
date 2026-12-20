from __future__ import annotations
import hashlib
import os
import tempfile
from pathlib import Path

from .config import get_settings

MAX_EDITOR_BYTES = 65536  # 64 KiB UTF-8 limit for editor reads/saves
MAX_LIST_SCAN = 1000      # fail if listing scans more than this many entries


class WorkspaceError(Exception):
    pass


class ConflictError(Exception):
    pass


def _is_within(root: Path, candidate: Path) -> bool:
    try:
        candidate.relative_to(root)
        return True
    except ValueError:
        return False


def _is_sensitive_part(part: str) -> bool:
    lower = part.lower()
    if lower == ".git":
        return True
    if lower == ".env" or lower.startswith(".env."):
        return True
    if lower.endswith((".pem", ".key", ".p12", ".pfx", ".jks")):
        return True
    if lower in {"id_rsa", "id_ed25519", "id_dsa", "id_ecdsa"}:
        return True
    if lower in {"credentials", "credentials.json", ".netrc", ".npmrc",
                 ".pypirc", ".aws"}:
        return True
    return False


def _check_sensitive(rel_path: str) -> None:
    parts = [p for p in Path(rel_path).parts if p not in ("", ".")]
    if not parts:
        raise WorkspaceError("empty path")
    for part in parts:
        if _is_sensitive_part(part):
            raise WorkspaceError(f"path touches forbidden file/dir: {rel_path}")


def _check_rel_path_lexical(rel_path: str) -> list[str]:
    """Lexical validation BEFORE any resolution: absolute paths and any '..'
    component (including internal ones) are rejected outright. Returns the
    normalized component list (excluding '' and '.')."""
    if rel_path is None:
        rel_path = ""
    if "\x00" in rel_path:
        raise WorkspaceError("NUL byte in path")
    p = Path(rel_path)
    if p.is_absolute():
        raise WorkspaceError("absolute paths are not allowed")
    parts: list[str] = []
    for part in rel_path.replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise WorkspaceError(f"'..' component not allowed: {rel_path}")
        parts.append(part)
    _check_sensitive(rel_path)
    return parts


def _validate_root_lexical_and_allowlist(project_root: Path) -> Path:
    """Validate the root BEFORE resolving symlinks:
      - must be absolute
      - no '..' components
      - existing directory
      - must be lexically within an allowlisted workspace root
    Then return resolved path. Symlink checks are separate."""
    if not project_root.is_absolute():
        raise WorkspaceError("project root must be absolute")
    if "\x00" in str(project_root):
        raise WorkspaceError("NUL byte in project root")
    if ".." in Path(project_root).parts:
        raise WorkspaceError("project root must not contain '..'")
    if project_root.is_symlink():
        raise WorkspaceError("project root is a symlink")
    if not project_root.exists():
        raise WorkspaceError(f"project root does not exist: {project_root}")
    if not project_root.is_dir():
        raise WorkspaceError(f"project root is not a directory: {project_root}")

    settings = get_settings()
    # Lexical containment against allowlist (compare unresolved forms too, so
    # a lexically-contained root cannot become out-of-scope via symlinks).
    lexical_ok = False
    for allowed in settings.workspace_roots:
        allowed_lex = Path(os.path.normpath(str(allowed)))
        candidate_lex = Path(os.path.normpath(str(project_root)))
        if _is_within(allowed_lex, candidate_lex) or allowed_lex == candidate_lex:
            lexical_ok = True
            break
    if not lexical_ok:
        raise WorkspaceError(
            f"project root {project_root} is not lexically under an allowed "
            "workspace root"
        )

    resolved = project_root.resolve()
    # After resolve, containment must still hold (catches symlink-induced
    # escape from the allowlist).
    any_resolved = False
    for allowed in settings.workspace_roots:
        try:
            allowed_resolved = allowed.resolve()
        except OSError:
            continue
        if _is_within(allowed_resolved, resolved) or allowed_resolved == resolved:
            any_resolved = True
            break
    if not any_resolved:
        raise WorkspaceError(
            f"project root {resolved} is not under an allowed workspace root"
        )
    return resolved


def _check_no_symlinks_anywhere(root: Path, parts: list[str]) -> None:
    """Reject if any lexical component under root (or the target) is a
    symlink. Uses lstat semantics via Path.is_symlink() without following."""
    if root.is_symlink():
        raise WorkspaceError("project root is a symlink")
    cur = root
    for part in parts:
        cur = cur / part
        try:
            if cur.is_symlink():
                raise WorkspaceError(f"symlink component rejected: {'/'.join(parts)}")
        except OSError as e:
            raise WorkspaceError(f"stat failed: {e.__class__.__name__}") from e


def _resolve_parts(root: Path, parts: list[str]) -> Path:
    cur = root
    for part in parts:
        cur = cur / part
    # Lexical containment check before any symlink resolution.
    norm = Path(os.path.normpath(str(cur)))
    if not _is_within(root, norm):
        raise WorkspaceError(f"path escapes workspace: {'/'.join(parts)}")
    resolved = cur.resolve()
    if not _is_within(root, resolved):
        raise WorkspaceError(f"path escapes workspace: {'/'.join(parts)}")
    return resolved


def resolve_in_workspace(project_root: Path, rel_path: str) -> Path:
    root = _validate_root_lexical_and_allowlist(project_root)
    parts = _check_rel_path_lexical(rel_path)
    if not parts:
        raise WorkspaceError("empty path")
    _check_no_symlinks_anywhere(root, parts)
    return _resolve_parts(root, parts)


def resolve_dir_in_workspace(project_root: Path, rel_path: str) -> Path:
    """Directory-only resolution: permits rel_path in {"", "."} to mean the
    project root itself. All sensitive-name, symlink, and traversal checks
    still apply."""
    root = _validate_root_lexical_and_allowlist(project_root)
    if rel_path is None:
        rel_path = ""
    if rel_path in {"", "."}:
        return root
    parts = _check_rel_path_lexical(rel_path)
    if not parts:
        raise WorkspaceError("empty path")
    _check_no_symlinks_anywhere(root, parts)
    return _resolve_parts(root, parts)


def list_dir(project_root: Path, rel_path: str = "") -> list[dict]:
    root = _validate_root_lexical_and_allowlist(project_root)
    if rel_path is None:
        rel_path = ""
    if rel_path in {"", "."}:
        target = root
    else:
        parts = _check_rel_path_lexical(rel_path)
        if not parts:
            raise WorkspaceError("empty path")
        _check_no_symlinks_anywhere(root, parts)
        target = _resolve_parts(root, parts)
    if not target.is_dir():
        raise WorkspaceError(f"not a directory: {rel_path}")

    out: list[dict] = []
    try:
        it = target.iterdir()
    except OSError as e:
        raise WorkspaceError(f"listing failed: {e.__class__.__name__}") from e
    scanned = 0
    try:
        for entry in it:
            scanned += 1
            if scanned > MAX_LIST_SCAN:
                raise WorkspaceError(
                    f"directory listing exceeds {MAX_LIST_SCAN} entries"
                )
            # Exclude symlinks entirely from listings.
            try:
                if entry.is_symlink():
                    continue
            except OSError:
                continue
            try:
                real = entry.resolve()
            except OSError:
                continue
            if not _is_within(root, real):
                continue
            try:
                rel = str(entry.relative_to(root))
            except ValueError:
                continue
            if any(_is_sensitive_part(p) for p in Path(rel).parts):
                continue
            try:
                is_dir = real.is_dir()
            except OSError:
                continue
            out.append({
                "name": entry.name,
                "path": rel,
                "type": "dir" if is_dir else "file",
            })
    except WorkspaceError:
        raise
    except OSError as e:
        raise WorkspaceError(f"listing failed: {e.__class__.__name__}") from e
    out.sort(key=lambda e: e["name"])
    return out


def _bounded_read_bytes(target: Path, max_bytes: int) -> bytes:
    """Read at most max_bytes+1 bytes; if more, caller detects overflow."""
    try:
        with target.open("rb") as f:
            return f.read(max_bytes + 1)
    except OSError as e:
        raise WorkspaceError(f"read failed: {e.__class__.__name__}") from e


def _bounded_sha256(target: Path, max_bytes: int) -> tuple[str, int]:
    """Streaming hash that stops after max_bytes+1; returns (hex, size_seen)."""
    h = hashlib.sha256()
    seen = 0
    try:
        with target.open("rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                h.update(chunk)
                seen += len(chunk)
                if seen > max_bytes:
                    break
    except OSError as e:
        raise WorkspaceError(f"hash failed: {e.__class__.__name__}") from e
    return h.hexdigest(), seen


def read_text(project_root: Path, rel_path: str, max_bytes: int = 65536) -> str:
    if rel_path is None or rel_path in {"", "."}:
        raise WorkspaceError("read_text requires a file path (not root)")
    target = resolve_in_workspace(project_root, rel_path)
    try:
        if not target.is_file():
            raise WorkspaceError(f"not a file: {rel_path}")
    except OSError as e:
        raise WorkspaceError(f"stat failed: {e.__class__.__name__}") from e
    data = _bounded_read_bytes(target, max_bytes)[:max_bytes]
    return data.decode("utf-8", errors="replace")


def sha256_of(project_root: Path, rel_path: str) -> str:
    target = resolve_in_workspace(project_root, rel_path)
    try:
        if not target.is_file():
            raise WorkspaceError(f"not a file: {rel_path}")
    except OSError as e:
        raise WorkspaceError(f"stat failed: {e.__class__.__name__}") from e
    h = hashlib.sha256()
    try:
        with target.open("rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                h.update(chunk)
    except OSError as e:
        raise WorkspaceError(f"hash failed: {e.__class__.__name__}") from e
    return h.hexdigest()


def read_file_editor(project_root: Path, rel_path: str) -> tuple[str, str]:
    """Editor read: returns (content, sha256). Enforces 64 KiB UTF-8 cap
    without reading the full file first."""
    if rel_path is None or rel_path in {"", "."}:
        raise WorkspaceError("file path required")
    target = resolve_in_workspace(project_root, rel_path)
    try:
        if not target.is_file():
            raise WorkspaceError(f"not a file: {rel_path}")
    except OSError as e:
        raise WorkspaceError(f"stat failed: {e.__class__.__name__}") from e
    raw = _bounded_read_bytes(target, MAX_EDITOR_BYTES)
    if len(raw) > MAX_EDITOR_BYTES:
        raise WorkspaceError(
            f"file exceeds {MAX_EDITOR_BYTES} bytes for editor"
        )
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise WorkspaceError("file is not valid UTF-8") from e
    return text, hashlib.sha256(raw).hexdigest()


def _existing_hash_bounded(target: Path) -> tuple[str, bool]:
    """Compute hash of an existing file with a hard size cap. Returns
    (hex, ok). If the file is larger than MAX_EDITOR_BYTES, ok=False."""
    h = hashlib.sha256()
    seen = 0
    try:
        with target.open("rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                h.update(chunk)
                seen += len(chunk)
                if seen > MAX_EDITOR_BYTES:
                    return "", False
    except OSError as e:
        raise WorkspaceError(f"hash failed: {e.__class__.__name__}") from e
    return h.hexdigest(), True


def write_file_editor(
    project_root: Path, rel_path: str, content: str, expected_sha256: str
) -> str:
    """User-initiated editor save. Conflict (stale hash) raises ConflictError
    so the router maps it to HTTP 409. Enforces 64 KiB UTF-8 cap and rejects
    sensitive paths and symlinks anywhere."""
    if rel_path is None or rel_path in {"", "."}:
        raise WorkspaceError("file path required")
    if not isinstance(content, str):
        raise WorkspaceError("content must be string")
    raw = content.encode("utf-8")
    if len(raw) > MAX_EDITOR_BYTES:
        raise WorkspaceError(
            f"content exceeds {MAX_EDITOR_BYTES} bytes UTF-8"
        )
    root = _validate_root_lexical_and_allowlist(project_root)
    parts = _check_rel_path_lexical(rel_path)
    if not parts:
        raise WorkspaceError("file path required")
    _check_no_symlinks_anywhere(root, parts)
    target = _resolve_parts(root, parts)

    if not isinstance(expected_sha256, str):
        raise WorkspaceError("expected_sha256 must be string")
    expected_sha256 = expected_sha256.strip()

    try:
        exists = target.exists()
    except OSError as e:
        raise WorkspaceError(f"stat failed: {e.__class__.__name__}") from e

    if expected_sha256 == "":
        if exists:
            raise ConflictError(
                f"conflict: {rel_path} already exists (expected new file)"
            )
    else:
        if not exists:
            raise ConflictError(f"conflict: {rel_path} does not exist")
        try:
            if not target.is_file():
                raise ConflictError(f"conflict: {rel_path} is not a regular file")
        except OSError as e:
            raise WorkspaceError(f"stat failed: {e.__class__.__name__}") from e
        current, ok = _existing_hash_bounded(target)
        if not ok:
            raise ConflictError(
                f"conflict: {rel_path} exceeds editor size cap; cannot verify "
                "expected_sha256"
            )
        if current != expected_sha256:
            raise ConflictError(
                f"conflict: {rel_path} modified (expected "
                f"{expected_sha256[:12]}, got {current[:12]})"
            )

    # Validate parent before creating it; ensure no symlink in path.
    parent = target.parent
    try:
        if parent.is_symlink():
            raise WorkspaceError(f"path escapes workspace: {rel_path}")
    except OSError as e:
        raise WorkspaceError(f"stat failed: {e.__class__.__name__}") from e
    try:
        parent.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        raise WorkspaceError(f"mkdir failed: {e.__class__.__name__}") from e
    try:
        parent_resolved = parent.resolve()
    except OSError as e:
        raise WorkspaceError(f"resolve failed: {e.__class__.__name__}") from e
    if not _is_within(root, parent_resolved):
        raise WorkspaceError(f"path escapes workspace: {rel_path}")

    try:
        fd, tmp_name = tempfile.mkstemp(prefix=".uca-tmp-", dir=str(parent))
    except OSError as e:
        raise WorkspaceError(f"temp file failed: {e.__class__.__name__}") from e
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, target)
    except OSError as e:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise WorkspaceError(f"write failed: {e.__class__.__name__}") from e
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return hashlib.sha256(raw).hexdigest()


def write_text_atomic(
    project_root: Path, rel_path: str, content: str, expected_sha256: str
) -> str:
    """Agent write path (kept compatible with BE-02B worker). Same safety as
    write_file_editor but raises WorkspaceError (not ConflictError) on stale
    so the worker feeds it back to the model."""
    if rel_path is None or rel_path in {"", "."}:
        raise WorkspaceError("write_text requires a file path (not root)")
    try:
        return write_file_editor(project_root, rel_path, content, expected_sha256)
    except ConflictError as e:
        raise WorkspaceError(str(e)) from e