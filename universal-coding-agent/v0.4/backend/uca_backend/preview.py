"""Explicit local preview server for a chosen project's static output.

Only files under an explicitly chosen static output directory are served.
Loopback only; Host header must be an exact loopback host; deny symlinks,
sensitive names, and default-deny risky extensions (.json/.txt/.md/.map).
Bound file read to 8 MiB. HEAD returns no body. Restrictive CSP.

NOT a sandbox, NOT a production server.
"""
from __future__ import annotations
import argparse
import http.server
import mimetypes
import socketserver
import sys
from pathlib import Path
from urllib.parse import unquote, urlparse

from .workspace import WorkspaceError, _check_rel_path_lexical

MAX_PREVIEW_BYTES = 8 * 1024 * 1024  # 8 MiB per file

# Deny .json/.txt/.md/.map by default (may carry secrets or metadata).
DENIED_SUFFIXES = {
    ".json", ".txt", ".md", ".map", ".env", ".yml", ".yaml", ".toml",
    ".ini", ".cfg", ".lock", ".pem", ".key", ".crt", ".p12", ".pfx",
}

ALLOWED_SUFFIXES = {
    ".html", ".htm", ".css", ".js", ".mjs",
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp",
    ".woff", ".woff2", ".ttf", ".otf",
}

CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "font-src 'self'; "
    "connect-src 'none'; "
    "form-action 'none'; "
    "object-src 'none'; "
    "base-uri 'none'; "
    "frame-ancestors 'none'"
)

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _check_root_safe(root: Path) -> Path:
    if not root.is_absolute():
        raise SystemExit("preview root must be absolute")
    if root.is_symlink():
        raise SystemExit("preview root must not be a symlink")
    # Reject any symlinked ancestor of root.
    probe = root
    while True:
        if probe.is_symlink():
            raise SystemExit(f"preview root has symlinked ancestor: {probe}")
        if probe.parent == probe:
            break
        probe = probe.parent
    if not root.exists() or not root.is_dir():
        raise SystemExit(f"preview root does not exist or is not a dir: {root}")
    return root.resolve()


def _safe_resolve(root: Path, url_path: str) -> Path:
    raw = unquote(url_path).lstrip("/")
    if raw == "":
        raw = "index.html"
    try:
        _check_rel_path_lexical(raw)
    except WorkspaceError as e:
        raise PermissionError(str(e))
    parts = [p for p in raw.split("/") if p not in ("", ".")]
    if not parts:
        raise PermissionError("empty path")
    cur = root
    for p in parts:
        cur = cur / p
        if cur.is_symlink():
            raise PermissionError("symlink rejected")
    target = cur.resolve()
    try:
        target.relative_to(root)
    except ValueError:
        raise PermissionError("escape")
    if not target.is_file():
        raise FileNotFoundError(raw)
    suffix = target.suffix.lower()
    if suffix in DENIED_SUFFIXES:
        raise PermissionError("file type denied by policy")
    if suffix not in ALLOWED_SUFFIXES:
        raise PermissionError("file type not previewable")
    return target


def _host_ok(host_header: str | None) -> bool:
    if not host_header:
        return False
    import re
    host_header = host_header.strip()
    if "@" in host_header or "/" in host_header or "?" in host_header:
        return False
    m = re.fullmatch(
        r"(?:(localhost|127\.0\.0\.1|\[::1\]))(?::(\d{1,5}))?",
        host_header.lower(),
    )
    if not m:
        return False
    port = m.group(2)
    if port is not None:
        p = int(port)
        if p < 1 or p > 65535:
            return False
    return True


class _Handler(http.server.BaseHTTPRequestHandler):
    root: Path = Path(".")

    def log_message(self, fmt, *args):
        # Avoid logging full request paths into stderr histories.
        sys.stderr.write("preview: request handled\n")

    def _deny_headers(self, status: int, msg: str):
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        body = (msg + "\n").encode()
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except OSError:
                pass

    def _dispatch(self, send_body: bool):
        if not _host_ok(self.headers.get("Host")):
            self._deny_headers(400, "invalid host")
            return
        parsed = urlparse(self.path)
        if parsed.path.endswith("/"):
            # Never serve directory listings.
            if parsed.path != "/":
                self._deny_headers(403, "directory listing denied")
                return
        try:
            target = _safe_resolve(self.root, parsed.path)
        except PermissionError as e:
            self._deny_headers(403, str(e))
            return
        except FileNotFoundError:
            self._deny_headers(404, "not found")
            return
        try:
            size = target.stat().st_size
        except OSError:
            self._deny_headers(500, "stat failed")
            return
        if size > MAX_PREVIEW_BYTES:
            self._deny_headers(413, "file too large")
            return
        ctype, _ = mimetypes.guess_type(str(target))
        try:
            with target.open("rb") as f:
                data = f.read(MAX_PREVIEW_BYTES + 1)
        except OSError:
            self._deny_headers(500, "read failed")
            return
        if len(data) > MAX_PREVIEW_BYTES:
            self._deny_headers(413, "file too large")
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if send_body:
            try:
                self.wfile.write(data)
            except OSError:
                pass

    def do_GET(self):  # noqa: N802
        self._dispatch(send_body=True)

    def do_HEAD(self):  # noqa: N802
        self._dispatch(send_body=False)

    def do_POST(self):  # noqa: N802
        self._deny_headers(405, "read-only preview")

    def do_PUT(self):  # noqa: N802
        self._deny_headers(405, "read-only preview")

    def do_DELETE(self):  # noqa: N802
        self._deny_headers(405, "read-only preview")


class _Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def serve(project_root: Path, port: int) -> None:
    root = _check_root_safe(project_root)
    handler = type("H", (_Handler,), {"root": root})
    with _Server(("127.0.0.1", port), handler) as httpd:
        print(f"preview: serving static output {root} on "
              f"http://127.0.0.1:{port} (loopback only; static; "
              "no directory listing)")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\npreview: stopped")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="uca_backend.preview")
    ap.add_argument("--project-root", required=True,
                    help="absolute path to a dedicated static output directory")
    ap.add_argument("--port", type=int, default=8766)
    args = ap.parse_args(argv)
    root = Path(args.project_root).expanduser()
    if not root.is_absolute():
        print("error: --project-root must be absolute", file=sys.stderr)
        return 2
    serve(root, args.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
