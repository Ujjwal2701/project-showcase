from __future__ import annotations
import time
import uuid
from pathlib import Path
from typing import List, Optional

from .config import get_settings
from .db import Database
from .models import Approval, Project, Task, TaskEvent, TaskWithEvents
from .workspace import WorkspaceError

VALID_STATUSES = {
    "queued", "running", "awaiting_approval",
    "succeeded", "failed", "cancelled",
}

MAX_MEMORY_BYTES = 16384  # 16 KiB cap on project memory text


class ProjectRootError(Exception):
    pass


class TaskStore:
    def __init__(self, db: Database) -> None:
        self._db = db

    # ---- projects ----
    def create_project(
        self, name: str, root: Optional[str] = None, project_id: Optional[str] = None
    ) -> Project:
        if root is None:
            raise ProjectRootError("root is required")
        try:
            root_resolved = self._validate_root(root)
        except WorkspaceError as e:
            raise ProjectRootError(str(e)) from e
        pid = project_id or uuid.uuid4().hex
        with self._db.connect() as conn:
            conn.execute(
                "INSERT INTO projects(id, name, root) VALUES (?, ?, ?)",
                (pid, name, root_resolved),
            )
        return Project(id=pid, name=name, root=root_resolved)

    def _validate_root(self, root: str) -> str:
        p = Path(root)
        if not p.is_absolute():
            raise WorkspaceError("root must be an absolute path")
        if not p.exists() or not p.is_dir():
            raise WorkspaceError("root must be an existing directory")
        resolved = p.resolve()
        settings = get_settings()
        allowed = False
        for allowed_root in settings.workspace_roots:
            try:
                resolved.relative_to(allowed_root.resolve())
                allowed = True
                break
            except ValueError:
                continue
        if not allowed:
            raise WorkspaceError(
                "root must be under operator allowlisted UCA_WORKSPACE_ROOTS"
            )
        return str(resolved)

    def list_projects(self) -> List[Project]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT id, name, root FROM projects ORDER BY name"
            ).fetchall()
        return [Project(id=r["id"], name=r["name"], root=r["root"]) for r in rows]

    def get_project(self, project_id: str) -> Optional[Project]:
        with self._db.connect() as conn:
            r = conn.execute(
                "SELECT id, name, root FROM projects WHERE id = ?", (project_id,)
            ).fetchone()
        if not r:
            return None
        return Project(id=r["id"], name=r["name"], root=r["root"])

    # ---- tasks ----
    def create_task(self, project_id: str, prompt: str, mode: str) -> Task:
        tid = uuid.uuid4().hex
        now = time.time()
        with self._db.connect() as conn:
            conn.execute(
                "INSERT INTO tasks(id, project_id, prompt, mode, status, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (tid, project_id, prompt, mode, "queued", now),
            )
        return Task(id=tid, project_id=project_id, prompt=prompt,
                    mode=mode, status="queued", created_at=now)

    def get_task(self, task_id: str) -> Optional[Task]:
        with self._db.connect() as conn:
            r = conn.execute(
                "SELECT id, project_id, prompt, mode, status, created_at"
                " FROM tasks WHERE id = ?", (task_id,)
            ).fetchone()
        if not r:
            return None
        return Task(
            id=r["id"], project_id=r["project_id"], prompt=r["prompt"],
            mode=r["mode"], status=r["status"], created_at=r["created_at"],
        )

    def set_status(self, task_id: str, status: str) -> None:
        if status not in VALID_STATUSES:
            raise ValueError(f"invalid status: {status}")
        with self._db.connect() as conn:
            conn.execute(
                "UPDATE tasks SET status = ? WHERE id = ?", (status, task_id)
            )

    def add_event(self, task_id: str, type_: str, message: str) -> int:
        if type_ not in {"message", "log", "error", "approval"}:
            raise ValueError(f"invalid event type: {type_}")
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT COALESCE(MAX(seq), 0) AS m FROM task_events WHERE task_id = ?",
                (task_id,),
            ).fetchone()
            seq = int(row["m"]) + 1
            conn.execute(
                "INSERT INTO task_events(task_id, seq, type, message)"
                " VALUES (?, ?, ?, ?)",
                (task_id, seq, type_, message),
            )
        return seq

    def get_task_with_events(self, task_id: str) -> Optional[TaskWithEvents]:
        task = self.get_task(task_id)
        if not task:
            return None
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT seq, type, message FROM task_events"
                " WHERE task_id = ? ORDER BY seq", (task_id,)
            ).fetchall()
        events = [TaskEvent(seq=r["seq"], type=r["type"], message=r["message"])
                  for r in rows]
        return TaskWithEvents(task=task, events=events)

    def fail_interrupted_tasks(self) -> int:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT id FROM tasks WHERE status IN"
                " ('queued','running','awaiting_approval')"
            ).fetchall()
            count = 0
            for r in rows:
                tid = r["id"]
                conn.execute(
                    "UPDATE tasks SET status = 'failed' WHERE id = ?", (tid,)
                )
                row = conn.execute(
                    "SELECT COALESCE(MAX(seq), 0) AS m FROM task_events WHERE task_id = ?",
                    (tid,),
                ).fetchone()
                seq = int(row["m"]) + 1
                conn.execute(
                    "INSERT INTO task_events(task_id, seq, type, message)"
                    " VALUES (?, ?, 'error', ?)",
                    (tid, seq, "interrupted: backend restarted before completion"),
                )
                count += 1
        return count

    # ---- approvals ----
    def create_approval(self, task_id: str, kind: str, summary: str,
                        payload: str) -> Approval:
        aid = uuid.uuid4().hex
        now = time.time()
        with self._db.connect() as conn:
            conn.execute(
                "INSERT INTO approvals(id, task_id, kind, summary, payload, status, created_at)"
                " VALUES (?, ?, ?, ?, ?, 'pending', ?)",
                (aid, task_id, kind, summary, payload, now),
            )
        return Approval(id=aid, task_id=task_id, kind=kind, summary=summary,
                        payload=payload, status="pending")

    def list_approvals(self, task_id: str) -> List[Approval]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT id, task_id, kind, summary, payload, status"
                " FROM approvals WHERE task_id = ? ORDER BY created_at",
                (task_id,),
            ).fetchall()
        return [Approval(id=r["id"], task_id=r["task_id"], kind=r["kind"],
                         summary=r["summary"], payload=r["payload"],
                         status=r["status"]) for r in rows]

    def get_approval(self, approval_id: str) -> Optional[Approval]:
        with self._db.connect() as conn:
            r = conn.execute(
                "SELECT id, task_id, kind, summary, payload, status"
                " FROM approvals WHERE id = ?", (approval_id,)
            ).fetchone()
        if not r:
            return None
        return Approval(id=r["id"], task_id=r["task_id"], kind=r["kind"],
                        summary=r["summary"], payload=r["payload"],
                        status=r["status"])

    def decide_approval(self, approval_id: str, approved: bool) -> Optional[Approval]:
        new_status = "approved" if approved else "rejected"
        with self._db.connect() as conn:
            cur = conn.execute(
                "UPDATE approvals SET status = ? WHERE id = ? AND status = 'pending'",
                (new_status, approval_id),
            )
            if cur.rowcount == 0:
                return None
        return self.get_approval(approval_id)

    # ---- project memory (Phase 04) ----
    def get_memory(self, project_id: str) -> tuple[str, float] | None:
        with self._db.connect() as conn:
            r = conn.execute(
                "SELECT text, updated_at FROM project_memory WHERE project_id = ?",
                (project_id,),
            ).fetchone()
        if not r:
            return None
        return r["text"], r["updated_at"]

    def set_memory(self, project_id: str, text: str) -> tuple[str, float]:
        if not isinstance(text, str):
            raise ValueError("memory text must be string")
        raw = text.encode("utf-8")
        if len(raw) > MAX_MEMORY_BYTES:
            raise ValueError(
                f"memory text exceeds {MAX_MEMORY_BYTES} bytes"
            )
        now = time.time()
        with self._db.connect() as conn:
            conn.execute(
                "INSERT INTO project_memory(project_id, text, updated_at)"
                " VALUES (?, ?, ?)"
                " ON CONFLICT(project_id) DO UPDATE SET"
                " text = excluded.text, updated_at = excluded.updated_at",
                (project_id, text, now),
            )
        return text, now

    def delete_memory(self, project_id: str) -> None:
        with self._db.connect() as conn:
            conn.execute(
                "DELETE FROM project_memory WHERE project_id = ?", (project_id,)
            )
