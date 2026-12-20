"""Phase 03 smoke tests. Run: python -m unittest tests.be03_smoke -v

No pytest required. Covers file list/read/save, symlink+sensitive rejection,
409 conflict, 64KiB cap, and the commands list + run (approval + execution)
flow."""
from __future__ import annotations
import asyncio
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


class BE03Smoke(unittest.TestCase):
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
        os.environ["UCA_ALLOWED_COMMANDS_JSON"] = json.dumps({
            "ok": ["python3", "ok.py"],
            "fail": ["python3", "fail.py"],
        })
        os.environ["UCA_COMMAND_TIMEOUT_S"] = "5"
        os.environ["UCA_COMMAND_OUTPUT_CAP"] = "4096"

        (self.ws / "ok.py").write_text("print('ok')\n")
        (self.ws / "fail.py").write_text("import sys; sys.exit(1)\n")
        (self.ws / "notes.txt").write_text("hello\n")
        (self.ws / ".env").write_text("SECRET=1\n")
        (self.ws / "sub").mkdir()
        (self.ws / "sub" / "a.txt").write_text("a\n")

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
        self._app = app
        return c

    async def _close(self, c):
        await c.aclose()
        await self._cm.__aexit__(None, None, None)

    async def _register(self, c):
        r = await c.post("/v1/projects", headers=AUTH,
                         json={"name": "p", "root": str(self.ws)})
        assert r.status_code == 201, r.text
        return r.json()["id"]

    # ---------- file list/read ----------

    def test_list_root_excludes_sensitive_and_symlinks(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                # Create symlinks: one escaping, one inside.
                (self.ws / "link_escape").symlink_to("/etc/passwd")
                (self.ws / "link_in").symlink_to(self.ws / "notes.txt")
                r = await c.get(f"/v1/projects/{pid}/files", headers=AUTH)
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertEqual(body["path"], "")
                names = {e["name"] for e in body["entries"]}
                self.assertIn("notes.txt", names)
                self.assertIn("sub", names)
                self.assertNotIn(".env", names)
                self.assertNotIn("link_escape", names)
                self.assertNotIn("link_in", names)
                # Entries carry relative path and type.
                by_name = {e["name"]: e for e in body["entries"]}
                self.assertEqual(by_name["notes.txt"]["type"], "file")
                self.assertEqual(by_name["notes.txt"]["path"], "notes.txt")
                self.assertEqual(by_name["sub"]["type"], "dir")
            finally:
                await self._close(c)
        self._run(go())

    def test_list_subdir(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.get(f"/v1/projects/{pid}/files",
                                headers=AUTH, params={"path": "sub"})
                self.assertEqual(r.status_code, 200)
                names = {e["name"] for e in r.json()["entries"]}
                self.assertEqual(names, {"a.txt"})
            finally:
                await self._close(c)
        self._run(go())

    def test_list_traversal_rejected(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.get(f"/v1/projects/{pid}/files",
                                headers=AUTH, params={"path": "../etc"})
                self.assertEqual(r.status_code, 400)
            finally:
                await self._close(c)
        self._run(go())

    def test_read_file_ok(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.get(f"/v1/projects/{pid}/file",
                                headers=AUTH, params={"path": "notes.txt"})
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertEqual(body["path"], "notes.txt")
                self.assertEqual(body["content"], "hello\n")
                self.assertEqual(len(body["sha256"]), 64)
            finally:
                await self._close(c)
        self._run(go())

    def test_read_sensitive_rejected(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.get(f"/v1/projects/{pid}/file",
                                headers=AUTH, params={"path": ".env"})
                self.assertEqual(r.status_code, 400)
            finally:
                await self._close(c)
        self._run(go())

    def test_read_through_symlink_rejected(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                os.symlink("/etc/hostname", self.ws / "link_to_host")
                r = await c.get(f"/v1/projects/{pid}/file",
                                headers=AUTH, params={"path": "link_to_host"})
                self.assertEqual(r.status_code, 400)
            finally:
                await self._close(c)
        self._run(go())

    # ---------- file save ----------

    def test_save_new_file(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.put(f"/v1/projects/{pid}/file", headers=AUTH, json={
                    "path": "fresh.txt",
                    "content": "new content\n",
                    "expected_sha256": "",
                })
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertEqual(body["path"], "fresh.txt")
                self.assertEqual(len(body["sha256"]), 64)
                self.assertEqual((self.ws / "fresh.txt").read_text(), "new content\n")
                # Second save with empty expected now 409.
                r2 = await c.put(f"/v1/projects/{pid}/file", headers=AUTH, json={
                    "path": "fresh.txt", "content": "x", "expected_sha256": "",
                })
                self.assertEqual(r2.status_code, 409)
            finally:
                await self._close(c)
        self._run(go())

    def test_save_conflict_409(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                # Read current sha.
                r = await c.get(f"/v1/projects/{pid}/file",
                                headers=AUTH, params={"path": "notes.txt"})
                sha = r.json()["sha256"]
                # Modify on disk out-of-band so sha is stale.
                (self.ws / "notes.txt").write_text("changed\n")
                r2 = await c.put(f"/v1/projects/{pid}/file", headers=AUTH, json={
                    "path": "notes.txt", "content": "y", "expected_sha256": sha,
                })
                self.assertEqual(r2.status_code, 409)
            finally:
                await self._close(c)
        self._run(go())

    def test_save_64k_limit(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                big = "a" * (65536 + 1)
                r = await c.put(f"/v1/projects/{pid}/file", headers=AUTH, json={
                    "path": "big.txt", "content": big, "expected_sha256": "",
                })
                self.assertEqual(r.status_code, 400)
                self.assertFalse((self.ws / "big.txt").exists())
                # Exactly at cap is allowed.
                ok = "b" * 65536
                r2 = await c.put(f"/v1/projects/{pid}/file", headers=AUTH, json={
                    "path": "exact.txt", "content": ok, "expected_sha256": "",
                })
                self.assertEqual(r2.status_code, 200)
            finally:
                await self._close(c)
        self._run(go())

    def test_save_sensitive_and_traversal_rejected(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.put(f"/v1/projects/{pid}/file", headers=AUTH, json={
                    "path": ".env", "content": "x", "expected_sha256": "",
                })
                self.assertEqual(r.status_code, 400)
                r2 = await c.put(f"/v1/projects/{pid}/file", headers=AUTH, json={
                    "path": "../escape.txt", "content": "x", "expected_sha256": "",
                })
                self.assertEqual(r2.status_code, 400)
            finally:
                await self._close(c)
        self._run(go())

    # ---------- commands ----------

    def test_commands_list(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.get(f"/v1/projects/{pid}/commands", headers=AUTH)
                self.assertEqual(r.status_code, 200, r.text)
                names = {x["name"]: x["argv"] for x in r.json()["commands"]}
                self.assertEqual(names["ok"], ["python3", "ok.py"])
                self.assertEqual(names["fail"], ["python3", "fail.py"])
            finally:
                await self._close(c)
        self._run(go())

    def test_command_run_success(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.post(f"/v1/projects/{pid}/commands", headers=AUTH,
                                 json={"name": "ok", "cwd": ""})
                self.assertEqual(r.status_code, 201, r.text)
                tid = r.json()["task_id"]
                # Wait for pending approval.
                aid = None
                for _ in range(80):
                    rr = await c.get(f"/v1/tasks/{tid}/approvals", headers=AUTH)
                    for a in rr.json()["approvals"]:
                        if a["status"] == "pending":
                            aid = a["id"]
                            break
                    if aid:
                        break
                    await asyncio.sleep(0.05)
                self.assertIsNotNone(aid, "no pending approval appeared")
                # Approve.
                rr = await c.post(f"/v1/tasks/{tid}/approvals/{aid}",
                                  headers=AUTH, json={"approved": True})
                self.assertEqual(rr.status_code, 200)
                # Wait for terminal.
                for _ in range(100):
                    rr = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
                    if rr.json()["status"] in {"succeeded", "failed", "cancelled"}:
                        break
                    await asyncio.sleep(0.05)
                body = rr.json()
                self.assertEqual(body["status"], "succeeded", body)
                logs = " ".join(e["message"] for e in body["events"])
                self.assertIn("exit=0", logs)
                self.assertIn("stdout: ok", logs)
            finally:
                await self._close(c)
        self._run(go())

    def test_command_run_not_allowlisted(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.post(f"/v1/projects/{pid}/commands", headers=AUTH,
                                 json={"name": "rm -rf /", "cwd": ""})
                self.assertEqual(r.status_code, 400)
            finally:
                await self._close(c)
        self._run(go())

    def test_command_run_failure(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.post(f"/v1/projects/{pid}/commands", headers=AUTH,
                                 json={"name": "fail", "cwd": ""})
                tid = r.json()["task_id"]
                aid = None
                for _ in range(80):
                    rr = await c.get(f"/v1/tasks/{tid}/approvals", headers=AUTH)
                    for a in rr.json()["approvals"]:
                        if a["status"] == "pending":
                            aid = a["id"]
                            break
                    if aid:
                        break
                    await asyncio.sleep(0.05)
                self.assertIsNotNone(aid)
                await c.post(f"/v1/tasks/{tid}/approvals/{aid}",
                             headers=AUTH, json={"approved": True})
                for _ in range(100):
                    rr = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
                    if rr.json()["status"] in {"succeeded", "failed", "cancelled"}:
                        break
                    await asyncio.sleep(0.05)
                body = rr.json()
                self.assertEqual(body["status"], "failed")
                logs = " ".join(e["message"] for e in body["events"])
                self.assertIn("exit=1", logs)
            finally:
                await self._close(c)
        self._run(go())

    def test_command_rejected_approval_fails(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.post(f"/v1/projects/{pid}/commands", headers=AUTH,
                                 json={"name": "ok", "cwd": ""})
                tid = r.json()["task_id"]
                aid = None
                for _ in range(80):
                    rr = await c.get(f"/v1/tasks/{tid}/approvals", headers=AUTH)
                    for a in rr.json()["approvals"]:
                        if a["status"] == "pending":
                            aid = a["id"]
                            break
                    if aid:
                        break
                    await asyncio.sleep(0.05)
                self.assertIsNotNone(aid)
                await c.post(f"/v1/tasks/{tid}/approvals/{aid}",
                             headers=AUTH, json={"approved": False})
                for _ in range(100):
                    rr = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
                    if rr.json()["status"] in {"succeeded", "failed", "cancelled"}:
                        break
                    await asyncio.sleep(0.05)
                body = rr.json()
                self.assertEqual(body["status"], "failed")
                logs = " ".join(e["message"] for e in body["events"])
                self.assertIn("not approved", logs)
            finally:
                await self._close(c)
        self._run(go())


if __name__ == "__main__":
    unittest.main()
