from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import require_auth
from ..deps import get_store
from ..schemas import (
    ProjectCreateIn, ProjectCreateOut, ProjectOut, ProjectsOut,
)
from ..tasks import ProjectRootError, TaskStore

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get("/v1/projects", response_model=ProjectsOut)
async def list_projects(store: TaskStore = Depends(get_store)) -> ProjectsOut:
    projects = store.list_projects()
    return ProjectsOut(projects=[
        ProjectOut(id=p.id, name=p.name, root=p.root) for p in projects
    ])


@router.post("/v1/projects", response_model=ProjectCreateOut,
             status_code=status.HTTP_201_CREATED)
async def create_project(
    body: ProjectCreateIn,
    store: TaskStore = Depends(get_store),
) -> ProjectCreateOut:
    try:
        p = store.create_project(body.name, body.root)
    except ProjectRootError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return ProjectCreateOut(id=p.id, name=p.name, root=p.root or "")
