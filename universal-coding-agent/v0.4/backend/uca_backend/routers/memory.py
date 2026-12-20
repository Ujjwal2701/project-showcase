from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import require_auth
from ..deps import get_store
from ..schemas import MemoryDeleteOut, MemoryIn, MemoryOut
from ..tasks import TaskStore

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get("/v1/projects/{project_id}/memory", response_model=MemoryOut)
async def get_memory(
    project_id: str,
    store: TaskStore = Depends(get_store),
) -> MemoryOut:
    if store.get_project(project_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="project not found"
        )
    row = store.get_memory(project_id)
    if row is None:
        return MemoryOut(project_id=project_id, text="", updated_at=None)
    text, updated = row
    return MemoryOut(project_id=project_id, text=text, updated_at=updated)


@router.put("/v1/projects/{project_id}/memory", response_model=MemoryOut)
async def put_memory(
    project_id: str,
    body: MemoryIn,
    store: TaskStore = Depends(get_store),
) -> MemoryOut:
    if store.get_project(project_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="project not found"
        )
    try:
        text, updated = store.set_memory(project_id, body.text)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
        )
    return MemoryOut(project_id=project_id, text=text, updated_at=updated)


@router.delete("/v1/projects/{project_id}/memory",
               response_model=MemoryDeleteOut)
async def delete_memory(
    project_id: str,
    store: TaskStore = Depends(get_store),
) -> MemoryDeleteOut:
    if store.get_project(project_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="project not found"
        )
    store.delete_memory(project_id)
    return MemoryDeleteOut(project_id=project_id, deleted=True)
