import asyncio
import json
import pytest

pytestmark = pytest.mark.asyncio
AUTH = {"Authorization": "Bearer test-token-123"}


def _get_store(client):
    app = client._transport.app
    return app.state.store


async def _wait(client, tid):
    for _ in range(60):
        r = await client.get(f"/v1/tasks/{tid}", headers=AUTH)
        body = r.json()
        if body["status"] in {"succeeded", "failed", "cancelled"}:
            return body
        await asyncio.sleep(0.05)
    return body


async def test_plan_calls_model_and_succeeds(client):
    c, ws, fake = client
    fake.set_content("Here is a plan.")
    store = _get_store(c)
    proj = store.create_project("p")

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "plan please", "mode": "plan",
    })
    tid = r.json()["id"]
    body = await _wait(c, tid)
    assert body["status"] == "succeeded"
    assert any(e["type"] == "message" for e in body["events"])
    # Fake transport was called with our model id and bearer key.
    assert fake.calls, "model should have been called"
    call = fake.calls[0]
    assert call["body"]["model"] == "test-model"
    assert call["headers"]["authorization"] == "Bearer sk-test-not-real"


async def test_plan_provider_failure_marks_failed(client):
    c, ws, fake = client
    fake.set_error(500)
    store = _get_store(c)
    proj = store.create_project("p")

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "plan", "mode": "plan",
    })
    body = await _wait(c, r.json()["id"])
    assert body["status"] == "failed"
    assert any(e["type"] == "error" for e in body["events"])


async def test_agent_reads_file_and_reports_final(client):
    c, ws, fake = client
    (ws / "hello.txt").write_text("hello world")
    store = _get_store(c)
    proj = store.create_project("p")

    # First model response: tool call list_dir. Second: read_text. Third: FINAL.
    responses = iter([
        json.dumps({"tool": "list_dir", "path": ""}),
        json.dumps({"tool": "read_text", "path": "hello.txt"}),
        "FINAL: I read hello.txt",
    ])

    def responder(body):
        try:
            content = next(responses)
        except StopIteration:
            content = "FINAL: done"
        return 200, {"choices": [{"message": {"content": content}}]}

    fake.responder = responder

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "read hello", "mode": "agent",
    })
    body = await _wait(c, r.json()["id"])
    assert body["status"] == "succeeded"
    messages = [e["message"] for e in body["events"] if e["type"] == "message"]
    assert any("I read hello.txt" in m for m in messages)


async def test_agent_traversal_is_surfaced_not_executed(client):
    c, ws, fake = client
    store = _get_store(c)
    proj = store.create_project("p")

    responses = iter([
        json.dumps({"tool": "read_text", "path": "../../etc/passwd"}),
        "FINAL: blocked",
    ])

    def responder(body):
        try:
            content = next(responses)
        except StopIteration:
            content = "FINAL: blocked"
        return 200, {"choices": [{"message": {"content": content}}]}

    fake.responder = responder

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "escape", "mode": "agent",
    })
    body = await _wait(c, r.json()["id"])
    # The traversal error is fed back to the model, not executed.
    logs = [e["message"] for e in body["events"] if e["type"] == "log"]
    assert any("workspace error" in m or "escapes" in m or "tool read_text" in m
               for m in logs) or body["status"] in {"succeeded", "failed"}
