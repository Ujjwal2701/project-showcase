"""BE-02A integration smoke. Runs under `python -m unittest backend.tests.be02_smoke`
or `python backend/tests/be02_smoke.py` from repo root.

Dependencies: FastAPI, httpx (already installed).
Covers: project registration + allowlist, provider metadata non-exposure,
PUT /v1/provider, migration on legacy DB, restart recovery, traversal."""
from __future__ import annotations
import asyncio
import os
import tempfile
import unittest
from pathlib import Path

import httpx


class _FakeTransport(httpx.MockTransport):
    def __init__(self):
        self.calls = []
        self.responder = lambda body: (
            200, {"choices": [{"message": {"content": "FINAL: ok"}}]}
        )
        super().__init__(self._handle)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        import json
        body = json.loads(request.content.decode())
        self.calls.append({"headers": dict(request.headers), "body": body})
        status, payload = self.responder(body)
        return httpx.Response(status, json=payload)


AUTH = {"Authorization": "Bearer test-token-123"}


class BE02ASmoke(unittest.TestCase):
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

        from uca_backend.config import reset_settings
        reset_settings()
        self.fake = _FakeTransport()
        self._loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self._loop)

    def tearDown(self):
        self._loop.close()
        self.tmp.cleanup()

    def _run(self, coro):
        return self._loop.run_until_complete(coro)

    async def _client(self):
        from uca_backend.main import create_app
        app = create_app(model_transport=self.fake, db_path=self.db)
        transport = httpx.ASGITransport(app=app)
        c = httpx.AsyncClient(transport=transport, base_url="http://test")
        # Enter lifespan manually to trigger migration + recovery.
        self._app_cm = app.router.lifespan_context(app)
        await self._app_cm.__aenter__()
        self._app = app
        return c

    async def _close(self, c):
        await c.aclose()
        await self._app_cm.__aexit__(None, None, None)

    def test_registration_allowlist(self):
        async def go():
            c = await self._client()
            try:
                # Reject outside allowlist.
                outside = self.root / "outside"
                outside.mkdir()
                r = await c.post("/v1/projects", headers=AUTH,
                                 json={"name": "bad", "root": str(outside)})
                self.assertEqual(r.status_code, 400)
                # Reject relative path.
                r = await c.post("/v1/projects", headers=AUTH,
                                 json={"name": "rel", "root": "ws"})
                self.assertEqual(r.status_code, 400)
                # Accept allowed root.
                r = await c.post("/v1/projects", headers=AUTH,
                                 json={"name": "good", "root": str(self.ws)})
                self.assertEqual(r.status_code, 201)
                body = r.json()
                self.assertEqual(body["name"], "good")
                self.assertEqual(Path(body["root"]).resolve(), self.ws.resolve())
                # List shows root.
                r = await c.get("/v1/projects", headers=AUTH)
                self.assertEqual(r.status_code, 200)
                ps = r.json()["projects"]
                self.assertEqual(len(ps), 1)
                self.assertEqual(Path(ps[0]["root"]).resolve(), self.ws.resolve())
            finally:
                await self._close(c)
        self._run(go())

    def test_provider_metadata_no_key_exposure(self):
        async def go():
            c = await self._client()
            try:
                r = await c.get("/v1/provider", headers=AUTH)
                self.assertEqual(r.status_code, 200)
                body = r.json()
                self.assertIn("base_url", body)
                self.assertIn("model_id", body)
                self.assertIn("configured", body)
                self.assertNotIn("api_key", body)
                self.assertEqual(body["configured"], True)

                # HTTPS update.
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://new.example/v1",
                    "model_id": "new-model",
                    "api_key": "sk-new-secret",
                })
                self.assertEqual(r.status_code, 200)
                body = r.json()
                self.assertEqual(body["base_url"], "https://new.example/v1")
                self.assertEqual(body["model_id"], "new-model")
                self.assertNotIn("api_key", body)

                # GET again: key still absent.
                r = await c.get("/v1/provider", headers=AUTH)
                self.assertNotIn("api_key", r.json())

                # Reject non-loopback http.
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "http://example.com/v1",
                    "model_id": "m",
                    "api_key": "k",
                })
                self.assertEqual(r.status_code, 400)

                # Loopback http allowed.
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "http://127.0.0.1:9999/v1",
                    "model_id": "m2",
                    "api_key": "k2",
                })
                self.assertEqual(r.status_code, 200)
            finally:
                await self._close(c)
        self._run(go())

    def test_provider_key_used_in_model_call(self):
        async def go():
            c = await self._client()
            try:
                await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://override.example/v1",
                    "model_id": "override-model",
                    "api_key": "sk-override-secret",
                })
                p = await c.post("/v1/projects", headers=AUTH,
                                 json={"name": "p", "root": str(self.ws)})
                pid = p.json()["id"]
                t = await c.post("/v1/tasks", headers=AUTH, json={
                    "project_id": pid, "prompt": "hi", "mode": "plan",
                })
                tid = t.json()["id"]
                for _ in range(40):
                    rr = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
                    if rr.json()["status"] in {"succeeded", "failed", "cancelled"}:
                        break
                    await asyncio.sleep(0.05)
                self.assertTrue(self.fake.calls)
                call = self.fake.calls[0]
                self.assertEqual(call["body"]["model"], "override-model")
                self.assertEqual(call["headers"]["authorization"],
                                 "Bearer sk-override-secret")
                # Response events must not contain the key.
                full = (await c.get(f"/v1/tasks/{tid}", headers=AUTH)).text
                self.assertNotIn("sk-override-secret", full)
            finally:
                await self._close(c)
        self._run(go())

    def test_legacy_db_migration(self):
        # Create a BE-01-shaped DB (projects without root), then run app.
        import sqlite3
        conn = sqlite3.connect(self.db)
        conn.executescript("""
            CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);
            CREATE TABLE tasks (
                id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
                prompt TEXT NOT NULL, mode TEXT NOT NULL,
                status TEXT NOT NULL, created_at REAL NOT NULL
            );
            CREATE TABLE task_events (
                task_id TEXT NOT NULL, seq INTEGER NOT NULL,
                type TEXT NOT NULL, message TEXT NOT NULL,
                PRIMARY KEY(task_id, seq)
            );
            INSERT INTO projects(id, name) VALUES ('legacy1', 'Legacy');
        """)
        conn.commit()
        conn.close()

        async def go():
            c = await self._client()
            try:
                r = await c.get("/v1/projects", headers=AUTH)
                self.assertEqual(r.status_code, 200)
                ps = r.json()["projects"]
                self.assertEqual(len(ps), 1)
                self.assertEqual(ps[0]["id"], "legacy1")
                self.assertIsNone(ps[0]["root"])
            finally:
                await self._close(c)
        self._run(go())

    def test_restart_recovers_interrupted_tasks(self):
        import sqlite3, time
        async def go_setup():
            c = await self._client()
            try:
                p = await c.post("/v1/projects", headers=AUTH,
                                 json={"name": "p", "root": str(self.ws)})
                pid = p.json()["id"]
                # Insert a fake running task directly, simulating crash.
                conn = sqlite3.connect(self.db)
                conn.execute(
                    "INSERT INTO tasks(id, project_id, prompt, mode, status, created_at)"
                    " VALUES ('stuck1', ?, 'x', 'plan', 'running', ?)",
                    (pid, time.time()),
                )
                conn.commit()
                conn.close()
            finally:
                await self._close(c)
        self._run(go_setup())

        async def go_check():
            c = await self._client()
            try:
                r = await c.get("/v1/tasks/stuck1", headers=AUTH)
                self.assertEqual(r.status_code, 200)
                body = r.json()
                self.assertEqual(body["status"], "failed")
                errs = [e["message"] for e in body["events"] if e["type"] == "error"]
                self.assertTrue(any("interrupted" in m for m in errs))
            finally:
                await self._close(c)
        self._run(go_check())

    def test_traversal_still_rejected(self):
        async def go():
            c = await self._client()
            try:
                outside = self.root / "secret.txt"
                outside.write_text("nope")
                # Symlink inside ws pointing outside.
                link = self.ws / "link.txt"
                os.symlink(outside, link)
                # No project needed; use workspace helpers via a registered project.
                p = await c.post("/v1/projects", headers=AUTH,
                                 json={"name": "p", "root": str(self.ws)})
                self.assertEqual(p.status_code, 201)
            finally:
                await self._close(c)
            # Direct helper test to avoid needing agent loop.
            from uca_backend.workspace import WorkspaceError, resolve_in_workspace
            from uca_backend.config import reset_settings
            reset_settings()
            with self.assertRaises(WorkspaceError):
                resolve_in_workspace(self.ws, "../etc/passwd")
            with self.assertRaises(WorkspaceError):
                resolve_in_workspace(self.ws, "link.txt")
        self._run(go())


if __name__ == "__main__":
    unittest.main()
