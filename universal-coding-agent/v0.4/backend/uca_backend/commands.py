from __future__ import annotations
import asyncio
import os
import signal
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Optional, Tuple

from .config import Settings
from .workspace import WorkspaceError, resolve_dir_in_workspace


class CommandError(Exception):
    pass


@dataclass
class CommandResult:
    exit_code: int
    stdout: str
    stderr: str
    timed_out: bool
    truncated: bool


# Environment keys never passed to child processes.
_FORBIDDEN_ENV_KEYS = {
    "UCA_ACCESS_TOKEN",
    "UCA_MODEL_API_KEY",
    "UCA_MODEL_BASE_URL",
    "UCA_MODEL_ID",
    "UCA_ALLOWED_COMMANDS_JSON",
    "UCA_WORKSPACE_ROOTS",
}


def _clean_env() -> Dict[str, str]:
    env: Dict[str, str] = {}
    keep = {"PATH", "LANG", "LC_ALL", "HOME", "TMPDIR", "TERM", "PYTHONUNBUFFERED"}
    for k, v in os.environ.items():
        if k in _FORBIDDEN_ENV_KEYS:
            continue
        # Strip anything that looks like a credential carrier.
        if any(tok in k.upper() for tok in (
            "TOKEN", "SECRET", "API_KEY", "APIKEY", "PASSWORD", "PASSWD",
            "CREDENTIAL", "AUTH",
        )):
            continue
        if k in keep:
            env[k] = v
    # Always provide a minimal PATH so common tools resolve.
    env.setdefault("PATH", "/usr/local/bin:/usr/bin:/bin")
    return env


def resolve_command(settings: Settings, name: str) -> Tuple[str, ...]:
    if name not in settings.allowed_commands:
        raise CommandError(
            f"command {name!r} is not in operator allowlist "
            f"(set UCA_ALLOWED_COMMANDS_JSON)"
        )
    argv = settings.allowed_commands[name]
    if not argv:
        raise CommandError("empty command")
    return argv


async def run_command(
    settings: Settings,
    project_root: Path,
    cwd_rel: str,
    name: str,
    cancel_event: Optional[asyncio.Event] = None,
) -> CommandResult:
    argv = resolve_command(settings, name)
    cwd = resolve_dir_in_workspace(project_root, cwd_rel)
    if not cwd.is_dir():
        raise WorkspaceError(f"command cwd is not a directory: {cwd_rel}")

    timeout = settings.command_timeout_s
    cap = settings.command_output_cap
    env = _clean_env()

    proc = await asyncio.create_subprocess_exec(
        *argv,
        cwd=str(cwd),
        env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        stdin=asyncio.subprocess.DEVNULL,
        start_new_session=True,  # own process group for killpg
    )

    timed_out = False
    truncated = False
    out_chunks: list[bytes] = []
    err_chunks: list[bytes] = []
    out_len = 0
    err_len = 0

    async def _pump(stream, chunks, counter_name):
        nonlocal truncated
        try:
            while True:
                data = await stream.read(4096)
                if not data:
                    break
                if counter_name == "out":
                    nonlocal out_len
                    remaining = cap - out_len
                    if remaining <= 0:
                        truncated = True
                        continue
                    if len(data) > remaining:
                        data = data[:remaining]
                        truncated = True
                    chunks.append(data)
                    out_len += len(data)
                else:
                    nonlocal err_len
                    remaining = cap - err_len
                    if remaining <= 0:
                        truncated = True
                        continue
                    if len(data) > remaining:
                        data = data[:remaining]
                        truncated = True
                    chunks.append(data)
                    err_len += len(data)
        except asyncio.CancelledError:
            raise

    pump_out = asyncio.create_task(_pump(proc.stdout, out_chunks, "out"))
    pump_err = asyncio.create_task(_pump(proc.stderr, err_chunks, "err"))

    async def _wait_proc():
        return await proc.wait()

    wait_task = asyncio.create_task(_wait_proc())
    cancel_task = None
    if cancel_event is not None:
        cancel_task = asyncio.create_task(cancel_event.wait())

    try:
        done, pending = await asyncio.wait(
            {wait_task} | ({cancel_task} if cancel_task else set()),
            timeout=timeout,
            return_when=asyncio.FIRST_COMPLETED,
        )
        if wait_task not in done:
            if cancel_task is not None and cancel_task in done:
                # Client cancelled.
                pass
            else:
                timed_out = True
            await _kill_group(proc)
            try:
                await asyncio.wait_for(wait_task, timeout=2.0)
            except asyncio.TimeoutError:
                pass
        elif cancel_task is not None and cancel_task in done:
            # Race: process completed but cancel also fired. Let it stand.
            cancel_event.clear()
    except asyncio.CancelledError:
        # Direct runner.cancel() bypasses the wait() branch above; make sure
        # the child process group is killed before we propagate.
        await _kill_group(proc)
        try:
            await asyncio.wait_for(wait_task, timeout=2.0)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            pass
        raise
    finally:
        if cancel_task is not None and not cancel_task.done():
            cancel_task.cancel()
        try:
            await asyncio.wait_for(
                asyncio.gather(pump_out, pump_err, return_exceptions=True),
                timeout=2.0,
            )
        except asyncio.TimeoutError:
            # Bounded drain: cancel pumps and let them die.
            pump_out.cancel()
            pump_err.cancel()
            try:
                await asyncio.gather(pump_out, pump_err, return_exceptions=True)
            except Exception:
                pass
        except Exception:
            pass

    exit_code = proc.returncode if proc.returncode is not None else -1
    stdout = b"".join(out_chunks).decode("utf-8", errors="replace")
    stderr = b"".join(err_chunks).decode("utf-8", errors="replace")
    if timed_out and exit_code == 0:
        exit_code = 124
    return CommandResult(
        exit_code=exit_code,
        stdout=stdout,
        stderr=stderr,
        timed_out=timed_out,
        truncated=truncated,
    )


async def _kill_group(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    try:
        pgid = os.getpgid(proc.pid)
        os.killpg(pgid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError):
        try:
            proc.terminate()
        except ProcessLookupError:
            return
    try:
        await asyncio.wait_for(proc.wait(), timeout=1.0)
        return
    except asyncio.TimeoutError:
        pass
    try:
        pgid = os.getpgid(proc.pid)
        os.killpg(pgid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        try:
            proc.kill()
        except ProcessLookupError:
            pass
