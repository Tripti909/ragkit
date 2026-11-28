from collections.abc import Generator
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.models import Base
from app.settings import get_settings


def create_database_engine(database_url: str | None = None) -> Engine:
    url = make_url(database_url or get_settings().database_url)
    if url.get_backend_name() != "sqlite":
        raise ValueError("RagKit currently supports SQLite for application metadata")

    database_engine = create_engine(
        url,
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(database_engine, "connect")
    def enable_sqlite_foreign_keys(connection: Any, _: Any) -> None:
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return database_engine


engine = create_database_engine()
SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    expire_on_commit=False,
)


def init_db(database_engine: Engine = engine) -> None:
    database_path = database_engine.url.database
    if database_path and database_path != ":memory:":
        Path(database_path).expanduser().parent.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=database_engine)


def get_db() -> Generator[Session, None, None]:
    with SessionLocal() as session:
        yield session
