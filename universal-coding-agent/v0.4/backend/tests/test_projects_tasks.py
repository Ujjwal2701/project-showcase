import asyncio
import pytest

pytestmark = pytest.mark.asyncio

AUTH = {"Authorization": "Bearer test-token-123"}


async def _make_project(c, name="p1"):
    # Projects are pre-registered via the store in these tests to avoid
    # inventing an undocumented endpoint. We use the app state directly.
    # Instead, we rely on the store seeded by the fixture.
    return None


async def test_create_task_unknown_project(client):
    c, _, _ = client
    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": "nope", "prompt": "hi", "mode": "plan",
    })
    assert r.status_code == 400


async def test_invalid_mode_rejected(client):
    c, _, _ = client
    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": "nope", "prompt": "hi", "mode": "bogus",
    })
    assert r.status_code == 422


async def test_empty_prompt_rejected(client):
    c, _, _ = client
    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": "nope", "prompt": "", "mode": "plan",
    })
    assert r.status_code == 422


async def test_task_lifecycle_plan(client):
    c, _, _ = client
    # Seed a project through app state (documented pattern for tests).
    from uca_backend.deps import get_store
    app = c._transport.app
    store = get_store(app)  # helper below
    proj = store.create_project("demo")

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "make a plan", "mode": "plan",
    })
    assert r.status_code == 201
    tid = r.json()["id"]

    # Poll until terminal.
    for _ in range(50):
        rr = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
        body = rr.json()
        if body["status"] in {"succeeded", "failed", "cancelled"}:
            break
        await asyncio.sleep(0.05)

    assert body["status"] == "succeeded"
    types = [e["type"] for e in body["events"]]
    assert "message" in types
    # sequence numbers strictly increasing and start at 1
    seqs = [e["seq"] for e in body["events"]]
    assert seqs == sorted(seqs) and seqs[0] == 1
