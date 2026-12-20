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
    proj = store.create_project("p", root=str(ws))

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
    proj = store.create_project("p", root=str(ws))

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
    proj = store.create_project("p", root=str(ws))

    # First model response: tool call list_dir. Second: read_text. Third: FINAL.
    responses = iter([
        json.dumps({"tool": "list_dir", "path": ""}),
        json.dumps({"tool": "read_text", "path": "hello.txt"}),
        json.dumps({"tool":"final","summary":"I read hello.txt"}),
    ])

    def responder(body):
        try:
            content = next(responses)
        except StopIteration:
            content = json.dumps({"tool":"final","summary":"done"})
        return 200, {"choices": [{"message": {"content": content}}]}

    fake.responder = responder

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "read hello", "mode": "agent",
    })
    body = await _wait(c, r.json()["id"])
    assert body["status"] == "succeeded"
    messages = [e["message"] for e in body["events"] if e["type"] == "message"]
    assert any("I read hello.txt" in m for m in messages)
    assert any("hello world" in m.get("content", "") for m in fake.calls[-1]["body"]["messages"] if m.get("role") == "user")


async def test_agent_traversal_is_surfaced_not_executed(client):
    c, ws, fake = client
    store = _get_store(c)
    proj = store.create_project("p", root=str(ws))

    responses = iter([
        json.dumps({"tool": "read_text", "path": "../../etc/passwd"}),
        json.dumps({"tool":"final","summary":"blocked"}),
    ])

    def responder(body):
        try:
            content = next(responses)
        except StopIteration:
            content = json.dumps({"tool":"final","summary":"blocked"})
        return 200, {"choices": [{"message": {"content": content}}]}

    fake.responder = responder

    r = await c.post("/v1/tasks", headers=AUTH, json={
        "project_id": proj.id, "prompt": "escape", "mode": "agent",
    })
    body = await _wait(c, r.json()["id"])
    # The traversal error is fed back to the model, not executed.
    assert body["status"] == "succeeded"
    results = [m["content"] for m in fake.calls[-1]["body"]["messages"] if m.get("content", "").startswith("TOOL_RESULT:")]
    assert results
    assert "error" in json.loads(results[-1].split("TOOL_RESULT:", 1)[1])
    assert "root:" not in results[-1]
