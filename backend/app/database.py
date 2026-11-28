from collections.abc import Generator
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, event, inspect
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.models import Base, Project, SHARED_DEMO_PROJECT_ID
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
    _add_project_columns_for_existing_databases(database_engine)
    _ensure_shared_demo_project(database_engine)


def _add_project_columns_for_existing_databases(database_engine: Engine) -> None:
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        for table_name in ("documents", "pipelines"):
            if table_name not in inspector.get_table_names():
                continue
            column_names = {
                column["name"] for column in inspector.get_columns(table_name)
            }
            if "project_id" not in column_names:
                connection.exec_driver_sql(
                    f"ALTER TABLE {table_name} "
                    "ADD COLUMN project_id VARCHAR(36) REFERENCES projects(id)"
                )


def _ensure_shared_demo_project(database_engine: Engine) -> None:
    session_factory = sessionmaker(bind=database_engine, expire_on_commit=False)
    with session_factory() as session:
        if session.get(Project, SHARED_DEMO_PROJECT_ID) is None:
            session.add(
                Project(
                    id=SHARED_DEMO_PROJECT_ID,
                    name="RagKit Shared Demo",
                    description="Shared server-side project for the RagKit demo.",
                )
            )
            session.commit()


def get_db() -> Generator[Session, None, None]:
    with SessionLocal() as session:
        yield session
