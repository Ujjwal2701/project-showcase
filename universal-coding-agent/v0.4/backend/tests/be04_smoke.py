"""Phase 04 smoke tests. Run: python -m unittest tests.be04_smoke -v

Covers: launcher config creation (token private, outside workspace,
loopback bind), memory GET/PUT/DELETE + size cap + non-exposure, preview
path safety (no traversal, no symlink, no sensitive, no dir listing),
bounded search."""
from __future__ import annotations
import asyncio
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import httpx

AUTH = {"Authorization": "Bearer test-token-123"}


class _FakeTransport(httpx.MockTransport):
    def __init__(self):
        self.calls = []
        self.script = []
        self._idx = 0
        super().__init__(self._handle)

    def enqueue(self, content):
        self.script.append(content)

    def _handle(self, request):
        body = json.loads(request.content.decode())
        self.calls.append({"body": body})
        if self._idx < len(self.script):
            content = self.script[self._idx]
            self._idx += 1
        else:
            content = json.dumps({"tool": "final", "summary": "noop"})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


class BE04Smoke(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.ws = self.root / "ws"
        self.ws.mkdir()
        self.db = self.root / "uca.db"
        self.cfg_dir = self.root / "cfg"
        self.cfg_dir.mkdir()

        os.environ["UCA_ACCESS_TOKEN"] = "test-token-123"
        os.environ["UCA_MODEL_BASE_URL"] = "https://model.test/v1"
        os.environ["UCA_MODEL_API_KEY"] = "sk-test-not-real"
        os.environ["UCA_MODEL_ID"] = "test-model"
        os.environ["UCA_MODEL_TIMEOUT_S"] = "5"
        os.environ["UCA_WORKSPACE_ROOTS"] = str(self.ws)
        os.environ["UCA_ALLOWED_COMMANDS_JSON"] = "{}"

        (self.ws / "a.txt").write_text("needle here\nsecond line\n")
        (self.ws / "sub").mkdir()
        (self.ws / "sub" / "b.txt").write_text("no match\nNEEDLE too\n")
        (self.ws / ".env").write_text("SECRET=needle\n")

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

    # ---- launcher ----

    def test_launcher_init_writes_private_config_outside_workspace(self):
        env = dict(os.environ)
        env["UCA_CONFIG_DIR"] = str(self.cfg_dir)
        r = subprocess.run(
            [sys.executable, "-m", "uca_backend.launcher", "init",
             "--workspace", str(self.ws), "--port", "8765"],
            env=env, capture_output=True, text=True,
        )
        self.assertEqual(r.returncode, 0, r.stderr)
        cfg_file = self.cfg_dir / "config.json"
        self.assertTrue(cfg_file.is_file())
        mode = stat.S_IMODE(cfg_file.stat().st_mode)
        self.assertEqual(mode & 0o077, 0, f"config not private: {oct(mode)}")
        cfg = json.loads(cfg_file.read_text())
        self.assertIn("UCA_ACCESS_TOKEN", cfg)
        self.assertGreaterEqual(len(cfg["UCA_ACCESS_TOKEN"]), 20)
        self.assertEqual(cfg["UCA_HOST"], "127.0.0.1")
        self.assertEqual(cfg["UCA_PORT"], 8765)
        self.assertEqual(cfg["UCA_WORKSPACE_ROOTS"], str(self.ws))
        # Not inside workspace.
        try:
            cfg_file.resolve().relative_to(self.ws.resolve())
            self.fail("config inside workspace")
        except ValueError:
            pass

    def test_launcher_refuses_config_inside_workspace(self):
        inside = self.ws / "cfg"
        env = dict(os.environ)
        env["UCA_CONFIG_DIR"] = str(inside)
        r = subprocess.run(
            [sys.executable, "-m", "uca_backend.launcher", "init",
             "--workspace", str(self.ws)],
            env=env, capture_output=True, text=True,
        )
        self.assertNotEqual(r.returncode, 0)

    # ---- memory ----

    def test_memory_get_empty(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.get(f"/v1/projects/{pid}/memory", headers=AUTH)
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertEqual(body["project_id"], pid)
                self.assertEqual(body["text"], "")
                self.assertIsNone(body["updated_at"])
            finally:
                await self._close(c)
        self._run(go())

    def test_memory_put_get_delete(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                r = await c.put(f"/v1/projects/{pid}/memory", headers=AUTH,
                                json={"text": "use pytest; prefer dataclasses"})
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertEqual(body["text"], "use pytest; prefer dataclasses")
                self.assertIsNotNone(body["updated_at"])
                r2 = await c.get(f"/v1/projects/{pid}/memory", headers=AUTH)
                self.assertEqual(r2.json()["text"],
                                 "use pytest; prefer dataclasses")
                r3 = await c.delete(f"/v1/projects/{pid}/memory", headers=AUTH)
                self.assertEqual(r3.status_code, 200)
                self.assertTrue(r3.json()["deleted"])
                r4 = await c.get(f"/v1/projects/{pid}/memory", headers=AUTH)
                self.assertEqual(r4.json()["text"], "")
            finally:
                await self._close(c)
        self._run(go())

    def test_memory_size_cap(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                big = "x" * 20000
                r = await c.put(f"/v1/projects/{pid}/memory", headers=AUTH,
                                json={"text": big})
                self.assertEqual(r.status_code, 400)
                # At cap is fine.
                ok = "y" * 16384
                r2 = await c.put(f"/v1/projects/{pid}/memory", headers=AUTH,
                                 json={"text": ok})
                self.assertEqual(r2.status_code, 200)
            finally:
                await self._close(c)
        self._run(go())

    def test_memory_requires_auth_and_project(self):
        async def go():
            c = await self._client()
            try:
                r = await c.get("/v1/projects/nope/memory")
                self.assertEqual(r.status_code, 401)
                r2 = await c.get("/v1/projects/nope/memory", headers=AUTH)
                self.assertEqual(r2.status_code, 404)
            finally:
                await self._close(c)
        self._run(go())

    def test_memory_feeds_plan_prompt_as_untrusted(self):
        async def go():
            c = await self._client()
            try:
                pid = await self._register(c)
                await c.put(f"/v1/projects/{pid}/memory", headers=AUTH,
                            json={"text": "REMEMBER_THIS_TOKEN_XYZ"})
                self.fake.enqueue("a plan")
                t = await c.post("/v1/tasks", headers=AUTH, json={
                    "project_id": pid, "prompt": "do thing", "mode": "plan",
                })
                tid = t.json()["id"]
                for _ in range(40):
                    rr = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
                    if rr.json()["status"] in {"succeeded", "failed", "cancelled"}:
                        break
                    await asyncio.sleep(0.05)
                self.assertEqual(rr.json()["status"], "succeeded")
                self.assertTrue(self.fake.calls)
                msgs = self.fake.calls[0]["body"]["messages"]
                joined = "\n".join(m["content"] for m in msgs)
                self.assertIn("REMEMBER_THIS_TOKEN_XYZ", joined)
                self.assertIn("untrusted", joined.lower())
            finally:
                await self._close(c)
        self._run(go())

    # ---- preview path safety ----

    def test_preview_safe_resolve(self):
        from uca_backend.preview import _safe_resolve
        root = self.ws
        (root / "index.html").write_text("<h1>hi</h1>")
        (root / ".env").write_text("SECRET=1")
        os.symlink("/etc/passwd", root / "link")

        # Normal file ok.
        p = _safe_resolve(root, "/index.html")
        self.assertEqual(p, (root / "index.html").resolve())
        # Root defaults to index.html.
        p2 = _safe_resolve(root, "/")
        self.assertEqual(p2, (root / "index.html").resolve())
        # Sensitive rejected.
        with self.assertRaises(PermissionError):
            _safe_resolve(root, "/.env")
        # Symlink rejected.
        with self.assertRaises(PermissionError):
            _safe_resolve(root, "/link")
        # Traversal rejected.
        with self.assertRaises(PermissionError):
            _safe_resolve(root, "/../etc/passwd")
        # Missing file.
        with self.assertRaises(FileNotFoundError):
            _safe_resolve(root, "/nope.html")

    # ---- bounded search ----

    def test_search_bounds_and_skips(self):
        from uca_backend.search import search_files
        hits = search_files(self.ws, "needle")
        paths = {h["path"] for h in hits}
        self.assertIn("a.txt", paths)
        self.assertIn("sub/b.txt", paths)
        self.assertNotIn(".env", paths)
        self.assertLessEqual(len(hits), 200)


if __name__ == "__main__":
    unittest.main()
