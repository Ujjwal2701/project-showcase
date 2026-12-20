from __future__ import annotations
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..auth import require_auth
from ..deps import get_store
from ..schemas import SearchHitOut, SearchOut
from ..search import search_files
from ..tasks import TaskStore

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get("/v1/projects/{project_id}/search", response_model=SearchOut)
async def search_project(
    project_id: str,
    q: str = Query(min_length=1, max_length=256),
    path: str = Query(default=""),
    store: TaskStore = Depends(get_store),
) -> SearchOut:
    project = store.get_project(project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="project not found"
        )
    if not project.root:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="project has no root configured",
        )
    root = Path(project.root)
    try:
        hits = search_files(root, q, rel_root=path)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
        )
    except Exception as e:  # workspace/permission errors surface as 400
        from ..workspace import WorkspaceError
        if isinstance(e, WorkspaceError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
            )
        raise
    return SearchOut(
        query=q,
        hits=[
            SearchHitOut(path=h["path"], line=h["line"], text=h["text"])
            for h in hits
        ],
    )
