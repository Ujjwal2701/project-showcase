"""Phase 05 cold-start + provider test route smoke tests.
Run: python -m unittest tests.be05_coldstart_smoke -v

Covers: backend boots with NO provider env; authenticated PUT configures;
POST /v1/provider/test distinguishes error classes; auth required; no
secret exposure."""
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
        self.status = 200
        self.body = {"choices": [{"message": {"content": "pong"}}]}
        self.raise_timeout = False
        self.raise_network = False
        self.redirect = None
        super().__init__(self._handle)

    def _handle(self, request):
        self.calls.append({
            "url": str(request.url),
            "headers": dict(request.headers),
            "body": json.loads(request.content.decode() or "{}"),
        })
        if self.raise_timeout:
            raise httpx.TimeoutException("boom")
        if self.raise_network:
            raise httpx.ConnectError("boom")
        if self.redirect is not None:
            return httpx.Response(302, headers={"Location": self.redirect})
        return httpx.Response(self.status, json=self.body)


class ColdStartSmoke(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.ws = self.root / "ws"
        self.ws.mkdir()
        self.db = self.root / "uca.db"
        # Deliberately remove provider env to simulate cold start.
        for k in ("UCA_MODEL_BASE_URL", "UCA_MODEL_API_KEY", "UCA_MODEL_ID"):
            os.environ.pop(k, None)
        os.environ["UCA_ACCESS_TOKEN"] = "test-token-123"
        os.environ["UCA_WORKSPACE_ROOTS"] = str(self.ws)
        os.environ["UCA_ALLOWED_COMMANDS_JSON"] = "{}"
        os.environ["UCA_MODEL_TIMEOUT_S"] = "5"
        from uca_backend.config import reset_settings
        reset_settings()
        self.fake = _FakeTransport()
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)

    def tearDown(self):
        self.loop.close()
        self.tmp.cleanup()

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

    def test_cold_start_boots_and_provider_unconfigured(self):
        async def go():
            c = await self._client()
            try:
                r = await c.get("/v1/health")
                self.assertEqual(r.status_code, 200)
                r = await c.get("/v1/provider", headers=AUTH)
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertFalse(body["configured"])
                self.assertEqual(body["base_url"], "")
                self.assertEqual(body["model_id"], "")
                self.assertNotIn("api_key", body)
            finally:
                await self._close(c)
        self.loop.run_until_complete(go())

    def test_test_route_not_configured(self):
        async def go():
            c = await self._client()
            try:
                r = await c.post("/v1/provider/test", headers=AUTH)
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertFalse(body["ok"])
                self.assertEqual(body["code"], "not_configured")
                self.assertIn("message", body)
                self.assertIsInstance(body["latency_ms"], int)
                # No secret leaked.
                self.assertNotIn("api_key", r.text)
            finally:
                await self._close(c)
        self.loop.run_until_complete(go())

    def test_configure_then_test_ok(self):
        async def go():
            c = await self._client()
            try:
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://provider.example/v1",
                    "model_id": "m",
                    "api_key": "sk-secret-123",
                })
                self.assertEqual(r.status_code, 200, r.text)
                self.assertNotIn("api_key", r.text)
                r = await c.post("/v1/provider/test", headers=AUTH)
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertTrue(body["ok"], body)
                self.assertEqual(body["code"], "ok")
                self.assertTrue(self.fake.calls)
                call = self.fake.calls[0]
                self.assertEqual(call["body"]["model"], "m")
                self.assertEqual(call["headers"]["authorization"],
                                 "Bearer sk-secret-123")
                # Response must not expose the secret.
                self.assertNotIn("sk-secret-123", r.text)
            finally:
                await self._close(c)
        self.loop.run_until_complete(go())

    def test_error_classes(self):
        cases = [
            ("auth_failed", 401, None, None, None),
            ("invalid_model_or_endpoint", 404, None, None, None),
            ("invalid_model_or_endpoint", 400, None, None, None),
            ("rate_limited", 429, None, None, None),
            ("provider_error", 500, None, None, None),
            ("provider_error", 302, None, None, "https://evil.example/"),
            ("timeout", 0, True, None, None),
            ("network_error", 0, None, True, None),
            ("malformed_response", 200, None, None, None),
        ]
        async def go():
            c = await self._client()
            try:
                await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://provider.example/v1",
                    "model_id": "m", "api_key": "sk-secret-xyz",
                })
                for expected_code, status, timeout, network, redirect in cases:
                    self.fake.status = status
                    self.fake.raise_timeout = bool(timeout)
                    self.fake.raise_network = bool(network)
                    self.fake.redirect = redirect
                    if expected_code == "malformed_response":
                        self.fake.body = {"not": "valid"}
                    else:
                        self.fake.body = {"choices": [{"message": {"content": "x"}}]}
                    r = await c.post("/v1/provider/test", headers=AUTH)
                    self.assertEqual(r.status_code, 200, r.text)
                    body = r.json()
                    self.assertFalse(body["ok"], (expected_code, body))
                    self.assertEqual(body["code"], expected_code,
                                     f"expected {expected_code}, got {body}")
                    self.assertNotIn("sk-secret-xyz", r.text)
            finally:
                await self._close(c)
        self.loop.run_until_complete(go())

    def test_test_route_requires_auth(self):
        async def go():
            c = await self._client()
            try:
                r = await c.post("/v1/provider/test")
                self.assertEqual(r.status_code, 401)
            finally:
                await self._close(c)
        self.loop.run_until_complete(go())

    def test_provider_put_url_validation(self):
        async def go():
            c = await self._client()
            try:
                # userinfo rejected
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://u:p@example.com/v1",
                    "model_id": "m", "api_key": "k",
                })
                self.assertEqual(r.status_code, 400)
                # query rejected
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://example.com/v1?x=1",
                    "model_id": "m", "api_key": "k",
                })
                self.assertEqual(r.status_code, 400)
                # fragment rejected
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://example.com/v1#frag",
                    "model_id": "m", "api_key": "k",
                })
                self.assertEqual(r.status_code, 400)
                # non-loopback http rejected
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "http://example.com/v1",
                    "model_id": "m", "api_key": "k",
                })
                self.assertEqual(r.status_code, 400)
                # malformed port rejected
                r = await c.put("/v1/provider", headers=AUTH, json={
                    "base_url": "https://example.com:notaport/v1",
                    "model_id": "m", "api_key": "k",
                })
                self.assertEqual(r.status_code, 400)
            finally:
                await self._close(c)
        self.loop.run_until_complete(go())


if __name__ == "__main__":
    unittest.main()
