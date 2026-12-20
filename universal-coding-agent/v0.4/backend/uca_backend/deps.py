from __future__ import annotations
from fastapi import Request

from .config import Settings
from .model_client import ModelClient
from .provider import ProviderRegistry
from .tasks import TaskStore
from .worker import TaskWorker


def get_settings_dep(request: Request) -> Settings:
    return request.app.state.settings


def get_store(request: Request) -> TaskStore:
    return request.app.state.store


def get_model(request: Request) -> ModelClient:
    return request.app.state.model


def get_worker(request: Request) -> TaskWorker:
    return request.app.state.worker


def get_provider(request: Request) -> ProviderRegistry:
    return request.app.state.provider
