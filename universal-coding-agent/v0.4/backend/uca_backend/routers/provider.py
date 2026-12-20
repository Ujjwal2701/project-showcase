from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import require_auth
from ..deps import get_provider
from ..provider import ProviderError, ProviderRegistry
from ..schemas import ProviderOut, ProviderUpdateIn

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
