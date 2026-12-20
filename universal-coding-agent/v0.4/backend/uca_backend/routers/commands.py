from __future__ import annotations
import asyncio

from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import require_auth
from ..deps import get_settings_dep, get_store, get_worker
from ..config import Settings
from ..schemas import (
    CommandEntryOut, CommandRunIn, CommandRunOut, CommandsOut,
)
from ..tasks import TaskStore
from ..worker import TaskWorker
# Share the same task registry used by POST /v1/tasks/{id}/cancel so
# cancellation of a command task cancels the real runner.
from .tasks import _registry

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get("/v1/projects/{project_id}/commands", response_model=CommandsOut)
async def list_commands(
    project_id: str,
    store: TaskStore = Depends(get_store),
    settings: Settings = Depends(get_settings_dep),
) -> CommandsOut:
    if store.get_project(project_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="project not found"
        )
    return CommandsOut(commands=[
        CommandEntryOut(name=k, argv=list(v))
        for k, v in sorted(settings.allowed_commands.items())
    ])


@router.post("/v1/projects/{project_id}/commands", response_model=CommandRunOut,
             status_code=status.HTTP_201_CREATED)
async def run_command_endpoint(
    project_id: str,
    body: CommandRunIn,
    store: TaskStore = Depends(get_store),
    settings: Settings = Depends(get_settings_dep),
    worker: TaskWorker = Depends(get_worker),
) -> CommandRunOut:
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
    if body.name not in settings.allowed_commands:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"command {body.name!r} is not in operator allowlist",
        )

    # Create a deterministic "command" task record. The worker drives it
    # through approval and execution; logs are exposed via GET /v1/tasks/{id}.
    task = store.create_task(project_id, f"command:{body.name}", "command")
    store.add_event(task.id, "log", f"command task queued: {body.name}")

    runner = asyncio.create_task(
        worker.run_command_task(task.id, body.name, body.cwd)
    )
    _registry[task.id] = runner
    runner.add_done_callback(lambda _t, tid=task.id: _registry.pop(tid, None))

    return CommandRunOut(task_id=task.id, status="queued")