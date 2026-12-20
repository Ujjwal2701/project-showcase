from __future__ import annotations
from typing import Literal, List, Optional
from pydantic import BaseModel, Field


class HealthOut(BaseModel):
    status: Literal["ok"]
    version: str


class ProjectOut(BaseModel):
    id: str
    name: str
    root: Optional[str] = None


class ProjectsOut(BaseModel):
    projects: List[ProjectOut]


class ProjectCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    root: str = Field(min_length=1)


class ProjectCreateOut(BaseModel):
    id: str
    name: str
    root: str


class TaskCreateIn(BaseModel):
    project_id: str = Field(min_length=1)
    prompt: str = Field(min_length=1, max_length=20000)
    mode: Literal["plan", "agent"]


class TaskCreatedOut(BaseModel):
    id: str
    status: str


class EventOut(BaseModel):
    seq: int
    type: Literal["message", "log", "error", "approval"]
    message: str


class TaskDetailOut(BaseModel):
    id: str
    status: str
    events: List[EventOut]


class CancelOut(BaseModel):
    id: str
    status: str


class ProviderOut(BaseModel):
    base_url: str
    model_id: str
    configured: bool


class ProviderUpdateIn(BaseModel):
    base_url: str = Field(min_length=1)
    model_id: str = Field(min_length=1)
    api_key: Optional[str] = None


class ProviderTestOut(BaseModel):
    ok: bool
    code: str
    message: str
    latency_ms: int


class ApprovalOut(BaseModel):
    id: str
    kind: str
    summary: str
    status: str


class ApprovalsOut(BaseModel):
    approvals: List[ApprovalOut]


class ApprovalDecisionIn(BaseModel):
    approved: bool


class ApprovalDecisionOut(BaseModel):
    id: str
    status: str


class FileEntryOut(BaseModel):
    name: str
    path: str
    type: Literal["file", "dir"]


class FileListOut(BaseModel):
    path: str
    entries: List[FileEntryOut]


class FileReadOut(BaseModel):
    path: str
    content: str
    sha256: str


class FileSaveIn(BaseModel):
    path: str = Field(min_length=1)
    content: str
    expected_sha256: str


class FileSaveOut(BaseModel):
    path: str
    sha256: str


class CommandEntryOut(BaseModel):
    name: str
    argv: List[str]


class CommandsOut(BaseModel):
    commands: List[CommandEntryOut]


class CommandRunIn(BaseModel):
    name: str = Field(min_length=1)
    cwd: str = ""


class CommandRunOut(BaseModel):
    task_id: str
    status: str


class MemoryOut(BaseModel):
    project_id: str
    text: str
    updated_at: Optional[float] = None


class MemoryIn(BaseModel):
    text: str


class MemoryDeleteOut(BaseModel):
    project_id: str
    deleted: bool


class SearchHitOut(BaseModel):
    path: str
    line: int
    text: str


class SearchOut(BaseModel):
    query: str
    hits: List[SearchHitOut]
