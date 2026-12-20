from __future__ import annotations
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..auth import require_auth
from ..deps import get_store
from ..schemas import (
    FileEntryOut, FileListOut, FileReadOut, FileSaveIn, FileSaveOut,
)
from ..tasks import TaskStore
from ..workspace import (
    ConflictError, WorkspaceError, list_dir, read_file_editor, write_file_editor,
)

router = APIRouter(dependencies=[Depends(require_auth)])


def _project_root(store: TaskStore, project_id: str) -> Path:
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
    return Path(project.root)


@router.get("/v1/projects/{project_id}/files", response_model=FileListOut)
async def list_files(
    project_id: str,
    path: str = Query(default=""),
    store: TaskStore = Depends(get_store),
) -> FileListOut:
    root = _project_root(store, project_id)
    try:
        entries = list_dir(root, path)
    except WorkspaceError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return FileListOut(
        path=path,
        entries=[
            FileEntryOut(name=e["name"], path=e["path"], type=e["type"])
            for e in entries
        ],
    )


@router.get("/v1/projects/{project_id}/file", response_model=FileReadOut)
async def read_file(
    project_id: str,
    path: str = Query(min_length=1),
    store: TaskStore = Depends(get_store),
) -> FileReadOut:
    root = _project_root(store, project_id)
    try:
        content, sha = read_file_editor(root, path)
    except WorkspaceError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return FileReadOut(path=path, content=content, sha256=sha)


@router.put("/v1/projects/{project_id}/file", response_model=FileSaveOut)
async def save_file(
    project_id: str,
    body: FileSaveIn,
    store: TaskStore = Depends(get_store),
) -> FileSaveOut:
    root = _project_root(store, project_id)
    try:
        new_sha = write_file_editor(
            root, body.path, body.content, body.expected_sha256
        )
    except ConflictError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except WorkspaceError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return FileSaveOut(path=body.path, sha256=new_sha)
