import pytest

pytestmark = pytest.mark.asyncio


async def test_health_no_auth(client):
    c, _, _ = client
    r = await c.get("/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert isinstance(body["version"], str) and body["version"]


async def test_projects_requires_auth(client):
    c, _, _ = client
    r = await c.get("/v1/projects")
    assert r.status_code == 401


async def test_projects_bad_token(client):
    c, _, _ = client
    r = await c.get("/v1/projects", headers={"Authorization": "Bearer wrong"})
    assert r.status_code == 401


async def test_projects_good_token(client):
    c, _, _ = client
    r = await c.get("/v1/projects", headers={"Authorization": "Bearer test-token-123"})
    assert r.status_code == 200
    assert r.json() == {"projects": []}
