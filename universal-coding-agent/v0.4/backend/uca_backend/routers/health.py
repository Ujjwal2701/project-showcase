from __future__ import annotations
from fastapi import APIRouter

from .. import __version__
from ..schemas import HealthOut

router = APIRouter()


@router.get("/v1/health", response_model=HealthOut)
async def health() -> HealthOut:
    return HealthOut(status="ok", version=__version__)
