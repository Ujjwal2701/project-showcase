from __future__ import annotations
import os
import tempfile
from pathlib import Path

import httpx
import pytest
import pytest_asyncio

# Configure env BEFORE importing app modules that read settings lazily.
os.environ.setdefault("UCA_ACCESS_TOKEN", "test-token-123")
os.environ.setdefault("UCA_MODEL_BASE_URL", "https://model.test/v1")
os.environ.setdefault("UCA_MODEL_API_KEY", "sk-test-not-real")
os.environ.setdefault("UCA_MODEL_ID", "test-model")
os.environ.setdefault("UCA_MODEL_TIMEOUT_S", "5")

_tmp_roots = tempfile.mkdtemp(prefix="uca-roots-")
os.environ.setdefault("UCA_WORKSPACE_ROOTS", _tmp_roots)


class FakeModelTransport(httpx.MockTransport):
    """Configurable fake OpenAI chat-completions transport."""

    def __init__(self):
        self.calls: list[dict] = []
        self.responder = lambda body: (
            200,
            {"choices": [{"message": {"content": "FINAL: done"}}]},
        )
        super().__init__(self._handle)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        import json
        body = json.loads(request.content.decode())
        self.calls.append({"headers": dict(request.headers), "body": body})
        status, payload = self.responder(body)
        return httpx.Response(status, json=payload)

    def set_content(self, text: str) -> None:
        self.responder = lambda body: (
            200,
            {"choices": [{"message": {"content": text}}]},
        )

    def set_error(self, status: int) -> None:
        self.responder = lambda body: (status, {"error": "boom"})


@pytest.fixture
def fake_transport():
    return FakeModelTransport()


@pytest_asyncio.fixture
async def client(fake_transport, tmp_path):
    from uca_backend.config import reset_settings
    from uca_backend.main import create_app

    reset_settings()
    workspace = tmp_path / "ws"
    workspace.mkdir()
    os.environ["UCA_WORKSPACE_ROOTS"] = str(workspace)
    os.environ["UCA_ACCESS_TOKEN"] = "test-token-123"
    os.environ["UCA_MODEL_BASE_URL"] = "https://model.test/v1"
    os.environ["UCA_MODEL_API_KEY"] = "sk-test-not-real"
    os.environ["UCA_MODEL_ID"] = "test-model"
    os.environ["UCA_MODEL_TIMEOUT_S"] = "5"

    db_path = tmp_path / "test.db"
    app = create_app(
        model_transport=fake_transport,
        db_path=db_path,
        project_root=str(workspace),
    )
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        async with app.router.lifespan_context(app):
            yield c, workspace, fake_transport


AUTH = {"Authorization": "Bearer test-token-123"}
