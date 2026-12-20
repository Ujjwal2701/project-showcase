"""Phase 04 security follow-up smoke tests.
Run: python -m unittest tests.be04_security_smoke -v

Covers launcher rotation/symlink/permissions/authoritative-config/redaction,
preview host + CSP + extension denial + symlink ancestor rejection,
search endpoint."""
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
        super().__init__(self._handle)

    def _handle(self, request):
        body = json.loads(request.content.decode())
        self.calls.append({"body": body})
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": json.dumps(
                {"tool": "final", "summary": "noop"}
            )}}]},
        )


class LauncherSecuritySmoke(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.ws = self.root / "ws"
        self.ws.mkdir()
        self.cfg = self.root / "cfg"

    def tearDown(self):
        self.tmp.cleanup()

    def _env(self):
        e = dict(os.environ)
        e["UCA_CONFIG_DIR"] = str(self.cfg)
        return e

    def _init(self, rotate=False):
        args = [sys.executable, "-m", "uca_backend.launcher", "init",
                "--workspace", str(self.ws)]
        if rotate:
            args.append("--rotate")
        return subprocess.run(args, env=self._env(),
                              capture_output=True, text=True)

    def test_refuses_overwrite_without_rotate(self):
        self.assertEqual(self._init().returncode, 0)
        first = json.loads((self.cfg / "config.json").read_text())
        r2 = self._init()
        self.assertEqual(r2.returncode, 3, r2.stderr)
        second = json.loads((self.cfg / "config.json").read_text())
        self.assertEqual(first["UCA_ACCESS_TOKEN"], second["UCA_ACCESS_TOKEN"])

    def test_rotate_changes_token(self):
        self.assertEqual(self._init().returncode, 0)
        first = json.loads((self.cfg / "config.json").read_text())
        r = self._init(rotate=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        second = json.loads((self.cfg / "config.json").read_text())
        self.assertNotEqual(first["UCA_ACCESS_TOKEN"],
                            second["UCA_ACCESS_TOKEN"])

    def test_config_private_mode(self):
        self.assertEqual(self._init().returncode, 0)
        mode = stat.S_IMODE((self.cfg / "config.json").stat().st_mode)
        self.assertEqual(mode & 0o077, 0, oct(mode))

    def test_refuses_symlinked_config_dir(self):
        real = self.root / "real_cfg"
        real.mkdir()
        os.symlink(real, self.cfg)
        r = self._init()
        self.assertNotEqual(r.returncode, 0)

    def test_print_env_redacts_token(self):
        self.assertEqual(self._init().returncode, 0)
        r = subprocess.run(
            [sys.executable, "-m", "uca_backend.launcher", "print-env"],
            env=self._env(), capture_output=True, text=True,
        )
        self.assertEqual(r.returncode, 0, r.stderr)
        cfg = json.loads((self.cfg / "config.json").read_text())
        self.assertNotIn(cfg["UCA_ACCESS_TOKEN"], r.stdout)
        self.assertIn("redacted", r.stdout.lower())
        # No shell-executable export lines for the token.
        self.assertNotIn(f"export UCA_ACCESS_TOKEN=", r.stdout)

    def test_run_without_provider_env_is_allowed(self):
        # Phase 05: provider credentials are optional at startup.
        self.assertEqual(self._init().returncode, 0)
        env = self._env()
        for k in ("UCA_MODEL_BASE_URL", "UCA_MODEL_API_KEY", "UCA_MODEL_ID"):
            env.pop(k, None)
        # We don't launch uvicorn (would block); we only verify `run`
        # does not refuse due to missing provider env. Use a short timeout
        # and kill if it starts serving; exit code 0 or timeout both
        # indicate it passed the config guard. Missing uvicorn => code 2
        # with "uvicorn not installed" (acceptable in test env).
        try:
            r = subprocess.run(
                [sys.executable, "-m", "uca_backend.launcher", "run"],
                env=env, capture_output=True, text=True, timeout=3,
            )
            self.assertNotIn("must be set in environment", r.stderr)
        except subprocess.TimeoutExpired:
            # Server started and was killed by timeout: guard passed.
            pass


class PreviewSecuritySmoke(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.ws = self.root / "ws"
        self.ws.mkdir()
        (self.ws / "index.html").write_text("<h1>hi</h1>")
        (self.ws / "app.js").write_text("console.log(1)")
        (self.ws / "data.json").write_text('{"secret":"x"}')
        (self.ws / "notes.txt").write_text("hello")
        (self.ws / "README.md").write_text("# hi")
        (self.ws / "bundle.js.map").write_text("{}")
        (self.ws / ".env").write_text("SECRET=1")

    def tearDown(self):
        self.tmp.cleanup()

    def test_denied_extensions(self):
        from uca_backend.preview import _safe_resolve
        for bad in ("/data.json", "/notes.txt", "/README.md",
                    "/bundle.js.map", "/.env"):
            with self.assertRaises(PermissionError, msg=bad):
                _safe_resolve(self.ws, bad)

    def test_allowed_extensions(self):
        from uca_backend.preview import _safe_resolve
        for ok in ("/index.html", "/app.js"):
            p = _safe_resolve(self.ws, ok)
            self.assertTrue(p.is_file())

    def test_host_header_exact_loopback(self):
        from uca_backend.preview import _host_ok
        self.assertTrue(_host_ok("127.0.0.1"))
        self.assertTrue(_host_ok("127.0.0.1:8766"))
        self.assertTrue(_host_ok("localhost:8766"))
        self.assertTrue(_host_ok("[::1]:8766"))
        self.assertFalse(_host_ok("evil.com"))
        self.assertFalse(_host_ok("127.0.0.1.evil.com"))
        self.assertFalse(_host_ok("localhost.evil.com:8766"))
        self.assertFalse(_host_ok(None))

    def test_root_symlink_ancestor_rejected(self):
        from uca_backend.preview import _check_root_safe
        real = self.root / "real"
        real.mkdir()
        link = self.root / "link"
        os.symlink(real, link)
        with self.assertRaises(SystemExit):
            _check_root_safe(link)

    def test_head_has_no_body(self):
        """End-to-end HEAD check via a real server socket."""
        import http.client
        import threading
        from uca_backend.preview import _Handler, _Server, _check_root_safe

        root = _check_root_safe(self.ws)
        handler = type("H", (_Handler,), {"root": root})
        httpd = _Server(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("HEAD", "/index.html", headers={"Host": "127.0.0.1"})
            resp = conn.getresponse()
            body = resp.read()
            self.assertEqual(resp.status, 200)
            self.assertEqual(body, b"")
            csp = resp.getheader("Content-Security-Policy") or ""
            self.assertIn("connect-src 'none'", csp)
            self.assertIn("form-action 'none'", csp)
            self.assertIn("object-src 'none'", csp)
            self.assertIn("base-uri 'none'", csp)
            self.assertIn("frame-ancestors 'none'", csp)
            conn.close()
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_bad_host_header_rejected(self):
        import http.client
        import threading
        from uca_backend.preview import _Handler, _Server, _check_root_safe

        root = _check_root_safe(self.ws)
        handler = type("H", (_Handler,), {"root": root})
        httpd = _Server(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/index.html",
                         headers={"Host": "127.0.0.1.evil.example"})
            resp = conn.getresponse()
            resp.read()
            self.assertEqual(resp.status, 400)
            conn.close()
        finally:
            httpd.shutdown()
            httpd.server_close()


class SearchEndpointSmoke(unittest.TestCase):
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

    def test_search_endpoint(self):
        async def go():
            from uca_backend.main import create_app
            app = create_app(model_transport=self.fake, db_path=self.db)
            transport = httpx.ASGITransport(app=app)
            async with app.router.lifespan_context(app):
                async with httpx.AsyncClient(transport=transport,
                                             base_url="http://test") as c:
                    r = await c.post("/v1/projects", headers=AUTH,
                                     json={"name": "p", "root": str(self.ws)})
                    pid = r.json()["id"]
                    r = await c.get(
                        f"/v1/projects/{pid}/search", headers=AUTH,
                        params={"q": "needle"},
                    )
                    self.assertEqual(r.status_code, 200, r.text)
                    hits = r.json()["hits"]
                    paths = {h["path"] for h in hits}
                    self.assertIn("a.txt", paths)
                    self.assertIn("sub/b.txt", paths)
                    self.assertNotIn(".env", paths)
        self.loop.run_until_complete(go())


if __name__ == "__main__":
    unittest.main()
