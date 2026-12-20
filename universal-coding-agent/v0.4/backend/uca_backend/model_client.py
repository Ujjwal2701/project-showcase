from __future__ import annotations
from typing import Any, Dict, List
import httpx

from .provider import ProviderRegistry


class ModelError(Exception):
    pass


class ModelClient:
    """Reads provider config at request time so PUT /v1/provider takes effect
    immediately. No redirects. Never logs credentials."""

    def __init__(self, provider: ProviderRegistry, timeout_s: float,
                 transport: httpx.BaseTransport | None = None) -> None:
        self._provider = provider
        self._timeout_s = timeout_s
        self._transport = transport

    async def chat(self, messages: List[Dict[str, str]]) -> str:
        base_url, model_id, api_key = self._provider.current()
        if not (base_url and model_id and api_key):
            raise ModelError("provider is not configured")
        url = f"{base_url}/chat/completions"
        payload: Dict[str, Any] = {"model": model_id, "messages": messages}
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(
                timeout=self._timeout_s,
                transport=self._transport,
                follow_redirects=False,
            ) as client:
                resp = await client.post(url, json=payload, headers=headers)
        except httpx.TimeoutException as e:
            raise ModelError("model request timed out") from e
        except httpx.HTTPError as e:
            raise ModelError(f"model request failed: {e.__class__.__name__}") from e

        if resp.status_code in {301, 302, 303, 307, 308}:
            raise ModelError("model provider attempted redirect; refused")
        if resp.status_code >= 400:
            raise ModelError(f"model provider returned HTTP {resp.status_code}")
        try:
            data = resp.json()
            return data["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as e:
            raise ModelError("malformed model response") from e
