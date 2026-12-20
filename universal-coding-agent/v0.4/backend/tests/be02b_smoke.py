"""BE-02B smoke tests. Run: python -m unittest tests.be02b_smoke -v

Dependencies: FastAPI, httpx (already installed). No pytest required.
Covers: write approve/reject, stale hash, sensitive paths, command
success/failure, cancellation during approval, provider URL userinfo and
key-required-on-host-change."""
from __future__ import annotations
import asyncio
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path

import httpx

AUTH = {"Authorization": "Bearer test-token-123"}


class _FakeTransport(httpx.MockTransport):
    def __init__(self):
        self.calls = []
        self.script: list[str] = []
        self._idx = 0
        super().__init__(self._handle)

    def enqueue(self, content: str) -> None:
        self.script.append(content)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode())
        self.calls.append({"headers": dict(request.headers), "body": body})
        if self._idx < len(self.script):
            content = self.script[self._idx]
            self._idx += 1
        else:
            content = json.dumps({"tool": "final", "summary": "noop"})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


class BE02BSmoke(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.ws = self.root / "ws"
        self.ws.mkdir()
        self.db = self.root / "uca.db"

        os.environ["UCA_ACCESS_TOKEN"] = "test-token-123"
        os.environ["UCA_MODEL_BASE_URL"] = "https://model.test/v1"
        os.environ["UCA_MODEL_API_KEY"] = "sk-test-not-real"
        os.environ["UCA_MODEL_ID"] = "test-model"
        os.environ["UCA_MODEL_TIMEOUT_S"] = "5"
        os.environ["UCA_WORKSPACE_ROOTS"] = str(self.ws)
        # Allow a harmless command: python -c "print('hi')" would need quoting
        # issues; use sys.executable -c via a helper script instead.
        self.ws_ok = self.ws / "ok.py"
        self.ws_ok.write_text("print('ok'); import sys; sys.exit(0)\n")
        self.ws_fail = self.ws / "fail.py"
        self.ws_fail.write_text("print('bad'); import sys; sys.exit(1)\n")
        # Sleepy: writes a marker when it starts, sleeps, writes a second
        # marker only if it survives to completion. Cancel must prevent
        # "done.txt" from appearing.
        self.ws_sleepy = self.ws / "sleepy.py"
        self.ws_sleepy.write_text(
            "import os, time, pathlib, sys\n"
            "pathlib.Path('child.pid').write_text(str(os.getpid()))\n"
            "pathlib.Path('started.txt').write_text('yes')\n"
            "time.sleep(10)\n"
            "pathlib.Path('done.txt').write_text('yes')\n"
            "sys.exit(0)\n"
        )
        os.environ["UCA_ALLOWED_COMMANDS_JSON"] = json.dumps({
            "ok": ["python3", "ok.py"],
            "fail": ["python3", "fail.py"],
            "sleepy": ["python3", "sleepy.py"],
        })
        os.environ["UCA_COMMAND_TIMEOUT_S"] = "5"
        os.environ["UCA_COMMAND_OUTPUT_CAP"] = "4096"

        from uca_backend.config import reset_settings
        reset_settings()

        self.fake = _FakeTransport()
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)

    def tearDown(self):
        self.loop.close()
        self.tmp.cleanup()

    def _run(self, coro):
        return self.loop.run_until_complete(coro)

    async def _client(self):
        from uca_backend.main import create_app
        app = create_app(model_transport=self.fake, db_path=self.db)
        transport = httpx.ASGITransport(app=app)
        c = httpx.AsyncClient(transport=transport, base_url="http://test")
        self._cm = app.router.lifespan_context(app)
        await self._cm.__aenter__()
        return c

    async def _close(self, c):
        await c.aclose()
        await self._cm.__aexit__(None, None, None)

    async def _register(self, c):
        r = await c.post("/v1/projects", headers=AUTH,
                         json={"name": "p", "root": str(self.ws)})
        assert r.status_code == 201, r.text
        return r.json()["id"]

    async def _create_task(self, c, pid, prompt):
        r = await c.post("/v1/tasks", headers=AUTH, json={
            "project_id": pid, "prompt": prompt, "mode": "agent",
        })
        assert r.status_code == 201, r.text
        return r.json()["id"]

    async def _wait_status(self, c, tid, wanted, timeout=8.0):
        import time as _t
        deadline = _t.time() + timeout
        while _t.time() < deadline:
            r = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
            body = r.json()
            if body["status"] in wanted:
                return body
            await asyncio.sleep(0.05)
        r = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
        raise AssertionError(f"timeout waiting {wanted}, got {r.json()['status']}")

    async def _wait_approval(self, c, tid, timeout=8.0):
        import time as _t
        deadline = _t.time() + timeout
        while _t.time() < deadline:
            r = await c.get(f"/v1/tasks/{tid}/approvals", headers=AUTH)
            aps = r.json()["approvals"]
            for a in aps:
                if a["status"] == "pending":
                    return a
            await asyncio.sleep(0.05)
        raise AssertionError("no pending approval appeared")

    async def _decide(self, c, tid, aid, approved):
        r = await c.post(f"/v1/tasks/{tid}/approvals/{aid}", headers=AUTH,
                         json={"approved": approved})
        assert r.status_code == 200, r.text
        return r.json()

    # ---------- tests ----------

    def test_write_approved(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                target = "new.txt"
                content = "hello approved\n"
                sha_expected = ""  # new file
                self.fake.enqueue(json.dumps({
                    "tool": "write_text", "path": target,
                    "content": content, "expected_sha256": sha_expected,
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "wrote it"}))
                tid = await self._create_task(c, pid, "create file")
                ap = await self._wait_approval(c, tid)
                self.assertEqual(ap["kind"], "write_file")
                await self._decide(c, tid, ap["id"], True)
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertEqual(body["status"], "succeeded")
                written = (self.ws / target).read_text()
                self.assertEqual(written, content)
            finally:
                await self._close(c)
        self._run(go())

    def test_write_rejected(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                target = "nope.txt"
                self.fake.enqueue(json.dumps({
                    "tool": "write_text", "path": target,
                    "content": "x", "expected_sha256": "",
                }))
                self.fake.enqueue(json.dumps({
                    "tool": "final", "summary": "gave up",
                }))
                tid = await self._create_task(c, pid, "create file")
                ap = await self._wait_approval(c, tid)
                await self._decide(c, tid, ap["id"], False)
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertFalse((self.ws / target).exists())
                # Rejection should not be declared success.
                self.assertEqual(body["status"], "failed")
            finally:
                await self._close(c)
        self._run(go())

    def test_write_stale_hash(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                target = "exists.txt"
                (self.ws / target).write_text("old\n")
                self.fake.enqueue(json.dumps({
                    "tool": "write_text", "path": target,
                    "content": "new\n", "expected_sha256": "deadbeef",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "?"}))
                tid = await self._create_task(c, pid, "edit file")
                ap = await self._wait_approval(c, tid)
                await self._decide(c, tid, ap["id"], True)
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertEqual((self.ws / target).read_text(), "old\n")
                self.assertEqual(body["status"], "failed")
            finally:
                await self._close(c)
        self._run(go())

    def test_sensitive_paths_rejected(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                # Write to .env should fail before approval.
                self.fake.enqueue(json.dumps({
                    "tool": "write_text", "path": ".env",
                    "content": "X=1", "expected_sha256": "",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "?"}))
                tid = await self._create_task(c, pid, "write .env")
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertEqual(body["status"], "failed")
                self.assertFalse((self.ws / ".env").exists())
                # No approval should have been created.
                r = await c.get(f"/v1/tasks/{tid}/approvals", headers=AUTH)
                self.assertEqual(r.json()["approvals"], [])
            finally:
                await self._close(c)
        self._run(go())

    def test_command_success(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                self.fake.enqueue(json.dumps({
                    "tool": "run_command", "name": "ok", "cwd": ".",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "ran ok"}))
                tid = await self._create_task(c, pid, "run ok")
                ap = await self._wait_approval(c, tid)
                self.assertEqual(ap["kind"], "run_command")
                await self._decide(c, tid, ap["id"], True)
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertEqual(body["status"], "succeeded")
                logs = " ".join(e["message"] for e in body["events"])
                self.assertIn("exit=0", logs)
            finally:
                await self._close(c)
        self._run(go())

    def test_command_failure_not_success(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                self.fake.enqueue(json.dumps({
                    "tool": "run_command", "name": "fail", "cwd": "",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "ok?"}))
                tid = await self._create_task(c, pid, "run failing")
                ap = await self._wait_approval(c, tid)
                await self._decide(c, tid, ap["id"], True)
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                # Model tried final after failed verification => task failed.
                self.assertEqual(body["status"], "failed")
            finally:
                await self._close(c)
        self._run(go())

    def test_cancel_pending_approval_blocks_execution(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                target = "cancelled.txt"
                self.fake.enqueue(json.dumps({
                    "tool": "write_text", "path": target,
                    "content": "should not exist", "expected_sha256": "",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "?"}))
                tid = await self._create_task(c, pid, "cancel me")
                ap = await self._wait_approval(c, tid)
                cr = await c.post(f"/v1/tasks/{tid}/cancel", headers=AUTH)
                self.assertEqual(cr.status_code, 200)
                # Try to approve after cancel: must not execute.
                r = await c.post(f"/v1/tasks/{tid}/approvals/{ap['id']}",
                                 headers=AUTH, json={"approved": True})
                self.assertEqual(r.status_code, 200)
                body = await self._wait_status(c, tid, {"cancelled", "failed", "succeeded"})
                self.assertIn(body["status"], {"cancelled", "failed"})
                self.assertFalse((self.ws / target).exists())
            finally:
                await self._close(c)
        self._run(go())

    def test_cancel_during_command_kills_process(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                self.fake.enqueue(json.dumps({
                    "tool": "run_command", "name": "sleepy", "cwd": ".",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "?"}))
                tid = await self._create_task(c, pid, "run sleepy")
                ap = await self._wait_approval(c, tid)
                await self._decide(c, tid, ap["id"], True)
                # Wait until the child actually started (marker file), so a
                # false pass from an empty-cwd error is impossible.
                import time as _t
                started = self.ws / "started.txt"
                deadline = _t.time() + 5.0
                while _t.time() < deadline and not started.exists():
                    await asyncio.sleep(0.05)
                self.assertTrue(
                    started.exists(),
                    "child process never started (marker missing)",
                )
                # Read the child PID that sleepy.py wrote, so we can assert
                # termination directly rather than inferring from done.txt.
                pid_file = self.ws / "child.pid"
                self.assertTrue(pid_file.exists(),
                                "child did not record its PID")
                child_pid = int(pid_file.read_text().strip())
                # Sanity: process exists before cancel.
                alive_before = True
                try:
                    os.kill(child_pid, 0)
                except ProcessLookupError:
                    alive_before = False
                except PermissionError:
                    pass
                self.assertTrue(alive_before, "child was not alive before cancel")
                cr = await c.post(f"/v1/tasks/{tid}/cancel", headers=AUTH)
                self.assertEqual(cr.status_code, 200)
                body = await self._wait_status(c, tid, {"cancelled", "failed", "succeeded"})
                self.assertIn(body["status"], {"cancelled", "failed"})
                # Poll for PID termination (bounded), rather than sleeping
                # blindly. Process should be gone; zombies are reaped by
                # proc.wait(), so os.kill(pid,0) raising ProcessLookupError
                # (or killing a zombie we don't care about) is the signal.
                gone = False
                deadline = _t.time() + 3.0
                while _t.time() < deadline:
                    try:
                        os.kill(child_pid, 0)
                    except ProcessLookupError:
                        gone = True
                        break
                    except PermissionError:
                        gone = False
                        break
                    await asyncio.sleep(0.05)
                self.assertTrue(gone,
                                f"child PID {child_pid} still alive after cancel")
                # And it must not have reached completion.
                done = self.ws / "done.txt"
                self.assertFalse(
                    done.exists(),
                    "cancelled command completed anyway (process group not killed)",
                )
            finally:
                await self._close(c)
        self._run(go())

    def test_list_dir_root_allowed_read_root_prohibited(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                self.fake.enqueue(json.dumps({
                    "tool": "list_dir", "path": "",
                }))
                self.fake.enqueue(json.dumps({
                    "tool": "read_text", "path": "",
                }))
                self.fake.enqueue(json.dumps({
                    "tool": "final", "summary": "done",
                }))
                tid = await self._create_task(c, pid, "list root then bad read")
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertEqual(body["status"], "succeeded")
                # Tool results are fed back to the model, not logged as
                # events. Inspect the captured request payloads: the last
                # model call must contain the TOOL_RESULT for both calls.
                self.assertGreaterEqual(len(self.fake.calls), 3)
                last_messages = self.fake.calls[-1]["body"]["messages"]
                tool_results = [
                    m["content"] for m in last_messages
                    if m.get("role") == "user"
                    and isinstance(m.get("content"), str)
                    and m["content"].startswith("TOOL_RESULT:")
                ]
                self.assertGreaterEqual(len(tool_results), 2,
                                        f"expected >=2 TOOL_RESULTs, got {tool_results}")
                # First TOOL_RESULT is list_dir of root -> a JSON list of
                # entries (ok.py/fail.py/sleepy.py/started.txt etc.).
                first = tool_results[0][len("TOOL_RESULT:"):].strip()
                listed = json.loads(first)
                self.assertIsInstance(listed, list)
                names = {e["name"] for e in listed}
                self.assertIn("ok.py", names)
                self.assertIn("fail.py", names)
                # Second TOOL_RESULT is read_text root -> JSON error object.
                second = tool_results[1][len("TOOL_RESULT:"):].strip()
                err = json.loads(second)
                self.assertIn("error", err)
                self.assertTrue(
                    "read_text requires a file path" in err["error"]
                    or "not a file" in err["error"],
                    f"unexpected read_text root error: {err}",
                )
            finally:
                await self._close(c)
        self._run(go())

    def test_approval_summary_contains_full_content(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                content = "line1\nline2\nline3\n" * 100  # ~1800 bytes
                self.fake.enqueue(json.dumps({
                    "tool": "write_text", "path": "big.txt",
                    "content": content, "expected_sha256": "",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "wrote"}))
                tid = await self._create_task(c, pid, "write big")
                ap = await self._wait_approval(c, tid)
                self.assertIn("PROPOSED CONTENT", ap["summary"])
                # Full content must be present (not truncated to 512 bytes).
                self.assertIn(content, ap["summary"])
                await self._decide(c, tid, ap["id"], True)
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertEqual(body["status"], "succeeded")
                self.assertEqual((self.ws / "big.txt").read_text(), content)
            finally:
                await self._close(c)
        self._run(go())

    def test_write_too_large_for_approval_rejected(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                # Exceed MAX_APPROVAL_BODY (32768) but not MAX_WRITE_CONTENT
                # is impossible since both are 32768; instead exceed both.
                content = "x" * 40000
                self.fake.enqueue(json.dumps({
                    "tool": "write_text", "path": "huge.txt",
                    "content": content, "expected_sha256": "",
                }))
                self.fake.enqueue(json.dumps({"tool": "final", "summary": "?"}))
                tid = await self._create_task(c, pid, "write huge")
                body = await self._wait_status(c, tid, {"succeeded", "failed"})
                self.assertEqual(body["status"], "failed")
                self.assertFalse((self.ws / "huge.txt").exists())
                r = await c.get(f"/v1/tasks/{tid}/approvals", headers=AUTH)
                self.assertEqual(r.json()["approvals"], [])
            finally:
                await self._close(c)
        self._run(go())

    def test_provider_userinfo_rejected(self):
        async def go():
            c = await self._client()
            try:
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://user:pass@example.com/v1",
                    "model_id": "m", "api_key": "k",
                })
                self.assertEqual(r.status_code, 400)
            finally:
                await self._close(c)
        self._run(go())

    def test_provider_host_change_requires_new_key(self):
        async def go():
            c = await self._client()
            try:
                # Update to loopback with explicit key.
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "http://127.0.0.1:9999/v1",
                    "model_id": "m1", "api_key": "k1",
                })
                self.assertEqual(r.status_code, 200)
                # Change host without key: must be rejected.
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://other.example/v1",
                    "model_id": "m2",
                })
                self.assertEqual(r.status_code, 400)
                # Change host with new key: allowed.
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://other.example/v1",
                    "model_id": "m2", "api_key": "k2",
                })
                self.assertEqual(r.status_code, 200)
                # Metadata never leaks key.
                r = await c.get("/v1/provider", headers=AUTH)
                self.assertNotIn("api_key", r.json())
            finally:
                await self._close(c)
        self._run(go())


if __name__ == "__main__":
    unittest.main()
