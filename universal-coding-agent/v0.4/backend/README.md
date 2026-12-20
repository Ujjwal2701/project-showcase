# UCA Backend (BE-01 → BE-02B)

FastAPI foundation for Universal Coding Agent. SQLite persistence, bearer
auth, OpenAI-compatible model adapter, durable task event log, bounded
read-only + approval-gated write/command agent loop, cancellation, timeouts,
interrupt recovery.

## Safety posture

- Backend binds loopback by default (`UCA_HOST=127.0.0.1`). Only an
  authenticated local client should call it. No public exposure is supported.
- Model provider credentials come from env (`UCA_MODEL_API_KEY`) or an
  in-memory override via `PUT /v1/provider`. The key is never logged or
  returned. Changing `base_url` requires supplying a fresh `api_key` — old
  keys are never forwarded to a different host. URL userinfo is rejected.
  Provider HTTP redirects are refused.
- Workspaces: every project root must be an absolute existing directory
  under `UCA_WORKSPACE_ROOTS`. Path traversal, symlink escape, and sensitive
  paths (`.env*`, `.git`, SSH keys, `*.pem`, `*.key`, credential files) are
  rejected for reads AND writes.
- Agent mode:
  - Read-only tools (`list_dir`, `read_text`) run without approval.
  - `write_text` and `run_command` require explicit approval via
    `POST /v1/tasks/{id}/approvals/{approval_id}`.
  - Writes are atomic (temp file + `os.replace`) and require a matching
    SHA-256 of the current on-disk file (`expected_sha256=""` means "new file").
    Stale hashes abort the write.
  - There is **no delete tool**.
  - Commands: default **disabled**. Only exact argv entries configured by the
    host operator via `UCA_ALLOWED_COMMANDS_JSON` may run. No shell is invoked.
    Child processes run in their own process group, with a timeout and an
    output cap; on cancellation or timeout the process group is killed
    (SIGTERM then SIGKILL). Child env is a minimal allowlist; tokens and API
    keys are stripped.
- Success is only reported when the model emits `{"tool":"final"}` AND no
  pending approvals or unverified failures remain. Otherwise the task fails.
- Pending approvals cannot execute after cancel: the cancel endpoint rejects
  all pending approvals and signals in-flight commands/waits.

## IMPORTANT — no OS sandbox

Commands are NOT OS-sandboxed. They run with the backend user's filesystem
and network permissions, restricted only by the operator allowlist and
`cwd` validation. Only run commands against **isolated, disposable
workspaces**. Do not point `UCA_WORKSPACE_ROOTS` at sensitive directories.

## Environment

- `UCA_ACCESS_TOKEN` (required)
- `UCA_HOST` (default `127.0.0.1`), `UCA_PORT` (default `8000`)
- `UCA_DB_PATH` (default `uca.db`)
- `UCA_MODEL_BASE_URL`, `UCA_MODEL_API_KEY`, `UCA_MODEL_ID` (required)
- `UCA_MODEL_TIMEOUT_S` (default `30`)
- `UCA_WORKSPACE_ROOTS` (comma-separated absolute dirs; project roots must
  live inside these)
- `UCA_ALLOWED_COMMANDS_JSON` (JSON object mapping name -> argv array;
  default empty = commands disabled)
- `UCA_COMMAND_TIMEOUT_S` (default `60`)
- `UCA_COMMAND_OUTPUT_CAP` (default `32768` bytes per stream)

Example allowlist:

    UCA_ALLOWED_COMMANDS_JSON='{"pytest":["python","-m","pytest"],"lint":["ruff","check"]}'

## Setup / run / test

    cd backend
    python3 -m venv .venv && . .venv/bin/activate
    pip install -e ".[dev]"
    cp .env.example .env   # edit
    set -a; . ./.env; set +a
    uvicorn uca_backend.main:app --host "$UCA_HOST" --port "$UCA_PORT"

Standalone integration smoke (no pytest required):

    python -m unittest tests.be02b_smoke -v

## API v1

All except `/v1/health` require `Authorization: Bearer <UCA_ACCESS_TOKEN>`.

- `GET  /v1/health` → `{status:"ok",version}`
- `GET  /v1/projects` → `{projects:[{id,name,root?}]}`
- `POST /v1/projects` `{name,root}` → `{id,name,root}`
- `GET  /v1/provider` → `{base_url,model_id,configured}`
- `PUT  /v1/provider` `{base_url,model_id,api_key?}` → same metadata
- `POST /v1/tasks` `{project_id,prompt,mode}` → `{id,status}`
- `GET  /v1/tasks/{id}` → `{id,status,events:[{seq,type,message}]}`
- `POST /v1/tasks/{id}/cancel` → `{id,status}`
- `GET  /v1/tasks/{id}/approvals` → `{approvals:[{id,kind,summary,status}]}`
- `POST /v1/tasks/{id}/approvals/{aid}` `{approved}` → `{id,status}`
