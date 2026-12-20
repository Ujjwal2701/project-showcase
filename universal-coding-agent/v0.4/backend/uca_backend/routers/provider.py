from __future__ import annotations
import time

from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import require_auth
from ..deps import get_model, get_provider
from ..model_client import ModelClient, ModelError
from ..provider import ProviderError, ProviderRegistry
from ..schemas import ProviderOut, ProviderTestOut, ProviderUpdateIn

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get("/v1/provider", response_model=ProviderOut)
async def get_provider_meta(
    provider: ProviderRegistry = Depends(get_provider),
) -> ProviderOut:
    return ProviderOut(**provider.get_metadata())


@router.put("/v1/provider", response_model=ProviderOut)
async def put_provider(
    body: ProviderUpdateIn,
    provider: ProviderRegistry = Depends(get_provider),
) -> ProviderOut:
    try:
        meta = provider.update(body.base_url, body.model_id, body.api_key)
    except ProviderError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
        )
    return ProviderOut(**meta)


@router.post("/v1/provider/test", response_model=ProviderTestOut)
async def test_provider(
    model: ModelClient = Depends(get_model),
) -> ProviderTestOut:
    t0 = time.monotonic()
    try:
        await model.chat([
            {"role": "user", "content": "ping"},
        ])
    except ModelError as e:
        ms = int((time.monotonic() - t0) * 1000)
        return ProviderTestOut(
            ok=False,
            code=e.code,
            message=e.message,
            latency_ms=ms if ms > 0 else e.latency_ms,
        )
    except Exception:
        ms = int((time.monotonic() - t0) * 1000)
        # Never leak internals or secrets; generic provider_error.
        return ProviderTestOut(
            ok=False,
            code="provider_error",
            message="provider test failed",
            latency_ms=ms,
        )
    ms = int((time.monotonic() - t0) * 1000)
    return ProviderTestOut(
        ok=True,
        code="ok",
        message="provider responded",
        latency_ms=ms,
    )
