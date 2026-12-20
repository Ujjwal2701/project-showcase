from __future__ import annotations
import asyncio
from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import require_auth
from ..deps import get_store, get_worker
from ..schemas import (
    CancelOut, EventOut, TaskCreatedOut, TaskCreateIn, TaskDetailOut,
)
from ..tasks import TaskStore
from ..worker import TaskWorker

router = APIRouter(dependencies=[Depends(require_auth)])

_registry: dict[str, asyncio.Task] = {}


@router.post("/v1/tasks", response_model=TaskCreatedOut, status_code=201)
async def create_task(
    body: TaskCreateIn,
    store: TaskStore = Depends(get_store),
    worker: TaskWorker = Depends(get_worker),
) -> TaskCreatedOut:
    project = store.get_project(body.project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="unknown project_id"
        )
    task = store.create_task(body.project_id, body.prompt, body.mode)
    store.add_event(task.id, "log", "task queued")

    runner = asyncio.create_task(worker.run(task.id))
    _registry[task.id] = runner
    runner.add_done_callback(lambda _t, tid=task.id: _registry.pop(tid, None))

    return TaskCreatedOut(id=task.id, status="queued")


@router.get("/v1/tasks/{task_id}", response_model=TaskDetailOut)
async def get_task(
    task_id: str,
    store: TaskStore = Depends(get_store),
) -> TaskDetailOut:
    twe = store.get_task_with_events(task_id)
    if twe is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="not found")
    return TaskDetailOut(
        id=twe.task.id,
        status=twe.task.status,
        events=[EventOut(seq=e.seq, type=e.type, message=e.message) for e in twe.events],
    )


@router.post("/v1/tasks/{task_id}/cancel", response_model=CancelOut)
async def cancel_task(
    task_id: str,
    store: TaskStore = Depends(get_store),
    worker: TaskWorker = Depends(get_worker),
) -> CancelOut:
    task = store.get_task(task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="not found")
    if task.status in {"succeeded", "failed", "cancelled"}:
        return CancelOut(id=task.id, status=task.status)

    # Wake any pending approvals/commands via worker signals.
    worker.notify_task_cancelled(task_id)
    # Reject any pending approvals so they can never execute after cancel.
    for ap in store.list_approvals(task_id):
        if ap.status == "pending":
            store.decide_approval(ap.id, approved=False)

    runner = _registry.get(task_id)
    if runner and not runner.done():
        runner.cancel()
    else:
        store.set_status(task_id, "cancelled")
        store.add_event(task_id, "log", "cancelled (no active runner)")
    try:
        if runner:
            await asyncio.wait_for(asyncio.shield(runner), timeout=2.5)
    except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
        pass
    refreshed = store.get_task(task_id)
    return CancelOut(id=task_id, status=refreshed.status if refreshed else "cancelled")
