from __future__ import annotations
from dataclasses import dataclass
from typing import List, Optional


@dataclass
class Project:
    id: str
    name: str
    root: Optional[str] = None


@dataclass
class Task:
    id: str
    project_id: str
    prompt: str
    mode: str
    status: str
    created_at: float


@dataclass
class TaskEvent:
    seq: int
    type: str
    message: str


@dataclass
class TaskWithEvents:
    task: Task
    events: List[TaskEvent]


@dataclass
class Approval:
    id: str
    task_id: str
    kind: str
    summary: str
    payload: str
    status: str
