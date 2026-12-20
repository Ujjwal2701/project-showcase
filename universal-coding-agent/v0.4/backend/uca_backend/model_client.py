from __future__ import annotations
import time
from typing import Any, Dict, List, Optional

import httpx

from .provider import ProviderRegistry


class ModelError(Exception):
    def __init__(self, code: str, message: str, latency_ms: int = 0) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.latency_ms = latency_ms


class ModelClient:
    """Reads provider config at request time so PUT /v1/provider takes effect
    immediately. No redirects. Never logs credentials. Return contract of
    chat() is a plain str (assistant content)."""

    def __init__(self, provider: ProviderRegistry, timeout_s: float,
                 transport: httpx.BaseTransport | None = None) -> None:
        self._provider = provider
        self._timeout_s = timeout_s
        self._transport = transport

    async def chat(self, messages: List[Dict[str, str]]) -> str:
        base_url, model_id, api_key = self._provider.current()
        if not (base_url and model_id and api_key):
            raise ModelError("not_configured", "provider is not configured")
        url = f"{base_url}/chat/completions"
        payload: Dict[str, Any] = {"model": model_id, "messages": messages}
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        t0 = time.monotonic()
        try:
            async with httpx.AsyncClient(
                timeout=self._timeout_s,
                transport=self._transport,
                follow_redirects=False,
            ) as client:
                resp = await client.post(url, json=payload, headers=headers)
        except httpx.TimeoutException:
            ms = int((time.monotonic() - t0) * 1000)
            raise ModelError("timeout", "model request timed out", ms)
        except httpx.HTTPError as e:
            ms = int((time.monotonic() - t0) * 1000)
            raise ModelError(
                "network_error",
                f"model request failed: {e.__class__.__name__}",
                ms,
            )

        ms = int((time.monotonic() - t0) * 1000)

        if resp.status_code in {301, 302, 303, 307, 308}:
            raise ModelError(
                "provider_error",
                "model provider attempted redirect; refused",
                ms,
            )
        if resp.status_code == 401:
            raise ModelError("auth_failed", "provider rejected credentials", ms)
        if resp.status_code == 403:
            raise ModelError("auth_failed", "provider forbade request", ms)
        if resp.status_code == 404:
            raise ModelError(
                "invalid_model_or_endpoint",
                "endpoint or model not found",
                ms,
            )
        if resp.status_code == 429:
            raise ModelError("rate_limited", "provider rate-limited", ms)
        if resp.status_code == 400:
            raise ModelError(
                "invalid_model_or_endpoint",
                "provider rejected model or request",
                ms,
            )
        if resp.status_code >= 500:
            raise ModelError(
                "provider_error", f"provider HTTP {resp.status_code}", ms
            )
        if resp.status_code >= 400:
            raise ModelError(
                "provider_error", f"provider HTTP {resp.status_code}", ms
            )
        try:
            data = resp.json()
            content = data["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError):
            raise ModelError(
                "malformed_response", "malformed model response", ms
            )
        if not isinstance(content, str):
            raise ModelError(
                "malformed_response", "malformed model response", ms
            )
        return content
