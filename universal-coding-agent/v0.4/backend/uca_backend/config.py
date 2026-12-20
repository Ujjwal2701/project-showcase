from __future__ import annotations
import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, Optional, Tuple


@dataclass(frozen=True)
class Settings:
    access_token: str
    host: str
    port: int
    db_path: Path
    model_base_url: str
    model_api_key: str
    model_id: str
    model_timeout_s: float
    workspace_roots: Tuple[Path, ...]
    allowed_commands: Dict[str, Tuple[str, ...]] = field(default_factory=dict)
    command_timeout_s: float = 60.0
    command_output_cap: int = 32768


def _parse_allowed(raw: str) -> Dict[str, Tuple[str, ...]]:
    if not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except ValueError as e:
        raise RuntimeError("UCA_ALLOWED_COMMANDS_JSON is not valid JSON") from e
    if not isinstance(data, dict):
        raise RuntimeError("UCA_ALLOWED_COMMANDS_JSON must be an object")
    out: Dict[str, Tuple[str, ...]] = {}
    for key, argv in data.items():
        if not isinstance(key, str) or not key.strip():
            raise RuntimeError("allowed command key must be non-empty string")
        if not isinstance(argv, list) or not argv or not all(
            isinstance(a, str) and a for a in argv
        ):
            raise RuntimeError(
                f"allowed command {key!r} must be a non-empty list of strings"
            )
        out[key] = tuple(argv)
    return out


def load_settings() -> Settings:
    """Load settings. Provider credentials are OPTIONAL at startup: the
    backend can boot unconfigured and be configured later via
    PUT /v1/provider (in-memory) or by restarting with env vars set.
    Access token and workspace roots remain required."""
    token = os.environ.get("UCA_ACCESS_TOKEN", "").strip()
    if not token:
        raise RuntimeError("UCA_ACCESS_TOKEN is required")
    roots_raw = os.environ.get("UCA_WORKSPACE_ROOTS", "").strip()
    roots = tuple(
        Path(p).expanduser().resolve()
        for p in roots_raw.split(",")
        if p.strip()
    )
    allowed = _parse_allowed(os.environ.get("UCA_ALLOWED_COMMANDS_JSON", ""))
    return Settings(
        access_token=token,
        host=os.environ.get("UCA_HOST", "127.0.0.1"),
        port=int(os.environ.get("UCA_PORT", "8000")),
        db_path=Path(os.environ.get("UCA_DB_PATH", "uca.db")).expanduser(),
        model_base_url=os.environ.get("UCA_MODEL_BASE_URL", "").strip().rstrip("/"),
        model_api_key=os.environ.get("UCA_MODEL_API_KEY", "").strip(),
        model_id=os.environ.get("UCA_MODEL_ID", "").strip(),
        model_timeout_s=float(os.environ.get("UCA_MODEL_TIMEOUT_S", "30")),
        workspace_roots=roots,
        allowed_commands=allowed,
        command_timeout_s=float(os.environ.get("UCA_COMMAND_TIMEOUT_S", "60")),
        command_output_cap=int(os.environ.get("UCA_COMMAND_OUTPUT_CAP", "32768")),
    )


_settings: Optional[Settings] = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = load_settings()
    return _settings


def reset_settings() -> None:
    global _settings
    _settings = None
