from __future__ import annotations
from contextlib import asynccontextmanager

from fastapi import FastAPI

from . import __version__
from .config import get_settings
from .db import Database
from .model_client import ModelClient
from .provider import ProviderRegistry
from .routers import (
    approvals, commands, files, health, memory, projects, provider, search,
    tasks,
)
from .tasks import TaskStore
from .worker import TaskWorker


def create_app(*, model_transport=None, db_path=None) -> FastAPI:
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        path = db_path if db_path is not None else settings.db_path
        db = Database(path)
        store = TaskStore(db)
        store.fail_interrupted_tasks()
        provider_reg = ProviderRegistry(settings)
        model = ModelClient(
            provider_reg, timeout_s=settings.model_timeout_s,
            transport=model_transport,
        )
        worker = TaskWorker(store=store, settings=settings, model=model)
        app.state.settings = settings
        app.state.store = store
        app.state.provider = provider_reg
        app.state.model = model
        app.state.worker = worker
        yield

    app = FastAPI(title="UCA Backend", version=__version__, lifespan=lifespan)
    app.include_router(health.router)
    app.include_router(projects.router)
    app.include_router(provider.router)
    app.include_router(tasks.router)
    app.include_router(approvals.router)
    app.include_router(files.router)
    app.include_router(commands.router)
    app.include_router(memory.router)
    app.include_router(search.router)
    return app


app = create_app()
