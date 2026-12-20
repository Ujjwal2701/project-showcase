"""Local operator launcher for UCA backend.

Changes in this revision:
  - refuse to overwrite an existing config unless --rotate is given
  - atomic private write via tempfile.mkstemp in the private config dir
  - refuse symlinked config dir / file; verify mode 0600
  - config values (token, workspace roots, db path) are authoritative:
    environment cannot override them at launch
  - provider env (UCA_MODEL_BASE_URL/UCA_MODEL_API_KEY/UCA_MODEL_ID) is
    still read from the caller's environment (never stored in config)
  - print-env is redacted: no token, no shell-executable export lines
"""
from __future__ import annotations
import argparse
import json
import os
import secrets
import stat
import sys
import tempfile
from pathlib import Path

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
AUTHORITATIVE_KEYS = (
    "UCA_ACCESS_TOKEN",
    "UCA_HOST",
    "UCA_PORT",
    "UCA_DB_PATH",
    "UCA_WORKSPACE_ROOTS",
    "UCA_ALLOWED_COMMANDS_JSON",
)


def _default_config_dir() -> Path:
    env = os.environ.get("UCA_CONFIG_DIR")
    if env:
        return Path(env).expanduser()
    xdg = os.environ.get("XDG_CONFIG_HOME")
    if xdg:
        return Path(xdg).expanduser() / "uca"
    return Path.home() / ".config" / "uca"


def _config_file() -> Path:
    return _default_config_dir() / "config.json"


def _refuse_inside_workspace(path: Path, roots: list[Path]) -> None:
    try:
        rp = path.resolve()
    except OSError as e:
        raise SystemExit(f"cannot resolve config path: {e}")
    for w in roots:
        try:
            wr = w.resolve()
        except OSError:
            continue
        try:
            rp.relative_to(wr)
            raise SystemExit(
                f"refusing to place config inside workspace root: {wr}"
            )
        except ValueError:
            continue


def _check_dir_safe(path: Path, *, create: bool) -> None:
    """Refuse if path (or any ancestor we create) is a symlink. Ensure dir
    exists with mode 0700 when created."""
    if path.is_symlink():
        raise SystemExit(f"refusing symlinked config dir: {path}")
    # Check ancestors for symlink only up to existing parents.
    probe = path
    while True:
        if probe.is_symlink():
            raise SystemExit(f"refusing symlinked ancestor: {probe}")
        if probe.parent == probe:
            break
        probe = probe.parent
    if path.exists() and not path.is_dir():
        raise SystemExit(f"config dir path is not a directory: {path}")
    if not path.exists():
        if not create:
            raise SystemExit(f"config dir does not exist: {path}")
        try:
            path.mkdir(parents=True, exist_ok=False)
        except FileExistsError:
            pass
        except OSError as e:
            raise SystemExit(f"cannot create config dir: {e}")
        try:
            os.chmod(path, stat.S_IRWXU)
        except OSError:
            pass


def _check_file_safe(path: Path) -> None:
    if path.is_symlink():
        raise SystemExit(f"refusing symlinked config file: {path}")
    if not path.exists():
        raise SystemExit(f"config file missing: {path}")
    if not path.is_file():
        raise SystemExit(f"config path is not a regular file: {path}")
    st = path.stat()
    mode = stat.S_IMODE(st.st_mode)
    if mode & 0o077:
        raise SystemExit(
            f"refusing config with group/other permissions "
            f"({oct(mode)}); chmod 600 {path}"
        )


def _write_private_atomic(dir_path: Path, name: str, data: bytes) -> Path:
    """Write data atomically inside dir_path with mode 0600 using mkstemp."""
    fd, tmp_name = tempfile.mkstemp(prefix=".uca-cfg-", dir=str(dir_path))
    try:
        os.fchmod(fd, 0o600)
        os.write(fd, data)
        os.fsync(fd)
    finally:
        os.close(fd)
    target = dir_path / name
    if target.is_symlink():
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise SystemExit(f"refusing to replace symlinked config: {target}")
    os.replace(tmp_name, target)
    try:
        os.chmod(target, 0o600)
    except OSError:
        pass
    return target


def cmd_init(args: argparse.Namespace) -> int:
    ws = Path(args.workspace).expanduser()
    if not ws.is_absolute():
        print("error: --workspace must be an absolute path", file=sys.stderr)
        return 2
    if not ws.exists() or not ws.is_dir():
        print(f"error: workspace does not exist or is not a dir: {ws}",
              file=sys.stderr)
        return 2
    if ws.is_symlink():
        print("error: workspace must not be a symlink", file=sys.stderr)
        return 2

    cfg_dir = _default_config_dir()
    _refuse_inside_workspace(cfg_dir, [ws])
    _check_dir_safe(cfg_dir, create=True)

    cfg_file = _config_file()
    if cfg_file.exists() or cfg_file.is_symlink():
        if not args.rotate:
            print(
                f"error: config already exists at {cfg_file}; refusing to "
                "overwrite. Use --rotate to replace the token and settings.",
                file=sys.stderr,
            )
            return 3
        # Rotate: verify existing file is safe to read; then overwrite.
        if cfg_file.is_symlink():
            print(f"error: existing config is a symlink: {cfg_file}",
                  file=sys.stderr)
            return 3

    token = secrets.token_urlsafe(32)
    db_path = cfg_dir / "uca.db"
    cfg = {
        "UCA_ACCESS_TOKEN": token,
        "UCA_HOST": DEFAULT_HOST,
        "UCA_PORT": args.port,
        "UCA_DB_PATH": str(db_path),
        "UCA_WORKSPACE_ROOTS": str(ws),
        "UCA_ALLOWED_COMMANDS_JSON": os.environ.get(
            "UCA_ALLOWED_COMMANDS_JSON", "{}"
        ),
    }
    written = _write_private_atomic(
        cfg_dir, "config.json", json.dumps(cfg, indent=2).encode()
    )
    print(f"wrote {written} (mode 0600)")
    if args.rotate:
        print("rotated token: any previous token is now invalid")
    print("token is in that file; do not paste it into chat or logs.")
    print("model provider env (UCA_MODEL_BASE_URL, UCA_MODEL_API_KEY, "
          "UCA_MODEL_ID) must still be set in the environment before `run`.")
    return 0


def _load_cfg() -> dict:
    cfg_dir = _default_config_dir()
    _check_dir_safe(cfg_dir, create=False)
    p = _config_file()
    _check_file_safe(p)
    try:
        data = json.loads(p.read_text())
    except (OSError, ValueError) as e:
        raise SystemExit(f"cannot read config: {e}")
    if not isinstance(data, dict):
        raise SystemExit("config is not a JSON object")
    for k in AUTHORITATIVE_KEYS:
        if k not in data:
            raise SystemExit(f"config missing required key: {k}")
    return data


def cmd_print_env(_args: argparse.Namespace) -> int:
    """Redacted metadata only. Never prints the token or shell-evaluable
    export lines."""
    cfg = _load_cfg()
    redacted = {}
    for k, v in cfg.items():
        if k == "UCA_ACCESS_TOKEN":
            redacted[k] = f"<redacted len={len(str(v))}>"
        else:
            redacted[k] = v
    print(json.dumps(redacted, indent=2))
    print("# provider env (UCA_MODEL_BASE_URL/UCA_MODEL_API_KEY/UCA_MODEL_ID) "
          "must be supplied in the environment; never stored in config.")
    print("# token is in config.json; do not print or paste it.")
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    cfg = _load_cfg()
    for k in ("UCA_MODEL_BASE_URL", "UCA_MODEL_API_KEY", "UCA_MODEL_ID"):
        if not os.environ.get(k):
            print(f"error: {k} must be set in environment before run",
                  file=sys.stderr)
            return 2
    # Config is authoritative: overwrite env for these keys so the caller
    # cannot point the backend at a different token/workspace/db.
    for k in AUTHORITATIVE_KEYS:
        os.environ[k] = str(cfg[k])
    host = os.environ["UCA_HOST"]
    if host not in {"127.0.0.1", "localhost", "::1"}:
        print(f"error: refusing non-loopback UCA_HOST={host}", file=sys.stderr)
        return 2
    # Re-check the workspace root from config.
    ws = Path(cfg["UCA_WORKSPACE_ROOTS"])
    if ws.is_symlink():
        print("error: workspace root is a symlink; refusing", file=sys.stderr)
        return 2
    try:
        import uvicorn  # local import: no install performed here
    except ImportError:
        print("error: uvicorn not installed; this launcher does not install "
              "packages. Install uvicorn manually.", file=sys.stderr)
        return 2
    uvicorn.run(
        "uca_backend.main:app",
        host=host,
        port=int(os.environ["UCA_PORT"]),
        log_level="info",
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="uca_backend.launcher")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_init = sub.add_parser("init", help="create private config + token")
    p_init.add_argument("--workspace", required=True,
                        help="absolute path to allowlisted workspace root")
    p_init.add_argument("--port", type=int, default=DEFAULT_PORT)
    p_init.add_argument("--rotate", action="store_true",
                        help="replace an existing config (rotates token)")
    p_init.set_defaults(func=cmd_init)

    p_run = sub.add_parser("run", help="start uvicorn on 127.0.0.1:8765")
    p_run.set_defaults(func=cmd_run)

    p_env = sub.add_parser("print-env",
                           help="print redacted config metadata (no token)")
    p_env.set_defaults(func=cmd_print_env)

    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
