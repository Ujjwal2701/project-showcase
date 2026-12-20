from __future__ import annotations
import threading
from dataclasses import dataclass
from typing import Optional
from urllib.parse import urlparse

from .config import Settings


class ProviderError(Exception):
    pass


@dataclass
class ProviderState:
    base_url: str
    model_id: str
    api_key: str


class ProviderRegistry:
    """In-memory override on top of env fallback. Key is never exposed.
    Changing base_url requires a fresh explicit key (never forward old key
    to a different host)."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._lock = threading.Lock()
        self._override: Optional[ProviderState] = None

    def _validate_url(self, url: str) -> None:
        p = urlparse(url)
        if p.scheme not in {"https", "http"} or not p.hostname:
            raise ProviderError("base_url must be https:// (or loopback http://)")
        if p.username is not None or p.password is not None:
            raise ProviderError("base_url must not contain userinfo")
        if p.scheme == "http":
            host = p.hostname.lower()
            if host not in {"127.0.0.1", "localhost", "::1"}:
                raise ProviderError("http:// only allowed for loopback hosts")
        if p.fragment or p.query:
            raise ProviderError("base_url must not include query or fragment")

    def _effective_base_url(self) -> str:
        with self._lock:
            o = self._override
        return o.base_url if o else self._settings.model_base_url

    def get_metadata(self) -> dict:
        with self._lock:
            o = self._override
        if o is not None:
            return {"base_url": o.base_url, "model_id": o.model_id, "configured": True}
        s = self._settings
        return {
            "base_url": s.model_base_url,
            "model_id": s.model_id,
            "configured": bool(s.model_base_url and s.model_id and s.model_api_key),
        }

    def current(self) -> tuple[str, str, str]:
        with self._lock:
            o = self._override
        if o is not None:
            return o.base_url, o.model_id, o.api_key
        s = self._settings
        return s.model_base_url, s.model_id, s.model_api_key

    def update(self, base_url: str, model_id: str, api_key: Optional[str]) -> dict:
        base_url = base_url.strip().rstrip("/")
        model_id = model_id.strip()
        if not model_id:
            raise ProviderError("model_id is required")
        self._validate_url(base_url)

        prev_base = self._effective_base_url()
        host_changed = (base_url != prev_base)

        with self._lock:
            existing_key = (
                self._override.api_key if self._override
                else self._settings.model_api_key
            )
            new_key = api_key.strip() if isinstance(api_key, str) else ""
            if not new_key:
                if host_changed:
                    raise ProviderError(
                        "base_url changed: an explicit api_key is required"
                    )
                if not existing_key:
                    raise ProviderError("api_key is required")
                new_key = existing_key
            self._override = ProviderState(
                base_url=base_url, model_id=model_id, api_key=new_key
            )
        return self.get_metadata()

    def clear_override(self) -> None:
        with self._lock:
            self._override = None
