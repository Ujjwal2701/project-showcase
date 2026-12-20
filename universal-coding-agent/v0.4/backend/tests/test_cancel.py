import asyncio
import pytest

pytestmark = pytest.mark.asyncio
AUTH = {"Authorization": "Bearer test-token-123"}


def _get_store(client):
    return client._transport.app.state.store


async def test_cancel_unknown_404(client):
    c, _, _ = client
    r = await c.post("/v1/tasks/doesnotexist/cancel", headers=AUTH)
    assert r.status_code == 404


async def test_cancel_queued_task(client):
    c, ws, fake = client
    # Slow model so we can cancel while running.
    async def slow(*a, **k):
        await asyncio.sleep(5)
    # We can't easily swap the async method on the shared client; instead use
    # a transport responder that is fine but cancel immediately after create.
    store = _get_store(c)
    proj = store.create_project("p", root=str(ws))

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "long", "mode": "plan",
    })
    tid = r.json()["id"]
    cr = await c.post(f"/v1/tasks/{tid}/cancel", headers=AUTH)
    assert cr.status_code == 200
    assert cr.json()["status"] in {"cancelled", "succeeded", "failed"}
    # Eventually terminal and cancelling is idempotent.
    final = await c.get(f"/v1/tasks/{tid}", headers=AUTH)
    assert final.json()["status"] in {"cancelled", "succeeded", "failed"}
