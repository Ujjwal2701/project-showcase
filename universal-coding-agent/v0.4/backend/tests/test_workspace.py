import os
import pytest

from uca_backend.config import reset_settings
from uca_backend.workspace import WorkspaceError, resolve_in_workspace


def test_path_traversal_rejected(tmp_path, monkeypatch):
    root = tmp_path / "ws"
    root.mkdir()
    monkeypatch.setenv("UCA_ACCESS_TOKEN", "x")
    monkeypatch.setenv("UCA_MODEL_BASE_URL", "https://m/v1")
    monkeypatch.setenv("UCA_MODEL_API_KEY", "k")
    monkeypatch.setenv("UCA_MODEL_ID", "m")
    monkeypatch.setenv("UCA_WORKSPACE_ROOTS", str(root))
    reset_settings()

    with pytest.raises(WorkspaceError):
        resolve_in_workspace(root, "../escape")
    with pytest.raises(WorkspaceError):
        resolve_in_workspace(root, "/etc/passwd")


def test_symlink_escape_rejected(tmp_path, monkeypatch):
    root = tmp_path / "ws"
    root.mkdir()
    outside = tmp_path / "outside.txt"
    outside.write_text("secret")
    link = root / "link.txt"
    os.symlink(outside, link)

    monkeypatch.setenv("UCA_ACCESS_TOKEN", "x")
    monkeypatch.setenv("UCA_MODEL_BASE_URL", "https://m/v1")
    monkeypatch.setenv("UCA_MODEL_API_KEY", "k")
    monkeypatch.setenv("UCA_MODEL_ID", "m")
    monkeypatch.setenv("UCA_WORKSPACE_ROOTS", str(root))
    reset_settings()

    with pytest.raises(WorkspaceError):
        resolve_in_workspace(root, "link.txt")
