from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import require_auth
from ..deps import get_store
from ..schemas import (
    ApprovalDecisionIn, ApprovalDecisionOut, ApprovalOut, ApprovalsOut,
)
from ..tasks import TaskStore
from ..worker import _notify_approval

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get("/v1/tasks/{task_id}/approvals", response_model=ApprovalsOut)
async def list_approvals(
    task_id: str,
    store: TaskStore = Depends(get_store),
) -> ApprovalsOut:
    if store.get_task(task_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="task not found"
        )
    rows = store.list_approvals(task_id)
    return ApprovalsOut(approvals=[
        ApprovalOut(id=a.id, kind=a.kind, summary=a.summary, status=a.status)
        for a in rows
    ])


@router.post("/v1/tasks/{task_id}/approvals/{approval_id}",
             response_model=ApprovalDecisionOut)
async def decide_approval(
    task_id: str,
    approval_id: str,
    body: ApprovalDecisionIn,
    store: TaskStore = Depends(get_store),
) -> ApprovalDecisionOut:
    if store.get_task(task_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="task not found"
        )
    approval = store.get_approval(approval_id)
    if approval is None or approval.task_id != task_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="approval not found"
        )
    # Refuse decisions on already-terminal tasks (cancel wins).
    task = store.get_task(task_id)
    if task and task.status == "cancelled":
        return ApprovalDecisionOut(id=approval_id, status=approval.status)
    if task and task.status in {"succeeded", "failed"}:
        return ApprovalDecisionOut(id=approval_id, status=approval.status)

    updated = store.decide_approval(approval_id, body.approved)
    if updated is None:
        current = store.get_approval(approval_id)
        return ApprovalDecisionOut(
            id=approval_id, status=current.status if current else approval.status
        )
    _notify_approval(approval_id)
    return ApprovalDecisionOut(id=approval_id, status=updated.status)
