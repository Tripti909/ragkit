import tempfile
import unittest
from pathlib import Path

from sqlalchemy import inspect, select
from sqlalchemy.engine import URL
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import create_database_engine, init_db
from app.models import Document, Execution, Pipeline, Project


class DatabaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory()
        database_path = Path(self.temp_directory.name) / "ragkit.db"
        database_url = URL.create(
            "sqlite+pysqlite",
            database=str(database_path),
        )
        self.engine = create_database_engine(str(database_url))
        init_db(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()
        self.temp_directory.cleanup()

    def test_initializes_and_persists_core_models(self) -> None:
        self.assertEqual(
            set(inspect(self.engine).get_table_names()),
            {"documents", "executions", "pipelines", "projects"},
        )

        with Session(self.engine) as session:
            project = Project(name="Support")
            session.add(project)
            session.flush()
            document = Document(
                project_id=project.id,
                filename="guide.pdf",
                storage_path="uploads/guide.pdf",
                content_type="application/pdf",
                size_bytes=1024,
            )
            pipeline = Pipeline(
                id="support-rag",
                project_id=project.id,
                name="Support RAG",
                schema_version="1.0",
                revision=1,
                definition={"id": "support-rag", "nodes": [], "edges": []},
            )
            session.add_all([document, pipeline])
            session.flush()

            execution = Execution(
                pipeline_id=pipeline.id,
                status="completed",
                input_data={"query": "Where is setup described?"},
                output_data={"answer": "In the setup guide."},
                trace=[{"nodeId": "answer", "status": "completed"}],
            )
            session.add(execution)
            session.commit()

            stored_document = session.get(Document, document.id)
            stored_execution = session.get(Execution, execution.id)
            self.assertEqual(stored_document.status, "uploaded")
            self.assertEqual(stored_document.project_id, project.id)
            self.assertEqual(stored_document.chunk_count, 0)
            self.assertEqual(stored_execution.trace[0]["nodeId"], "answer")

    def test_initialization_creates_shared_demo_project_idempotently(self) -> None:
        from app.models import SHARED_DEMO_PROJECT_ID

        init_db(self.engine)
        with Session(self.engine) as session:
            project = session.scalar(
                select(Project).where(Project.id == SHARED_DEMO_PROJECT_ID)
            )
            self.assertIsNotNone(project)
            self.assertEqual(project.name, "RagKit Shared Demo")

    def test_migrates_existing_document_and_pipeline_tables(self) -> None:
        legacy_url = URL.create(
            "sqlite+pysqlite",
            database=str(Path(self.temp_directory.name) / "legacy.db"),
        )
        legacy_engine = create_database_engine(str(legacy_url))
        try:
            with legacy_engine.begin() as connection:
                connection.exec_driver_sql(
                    """
                    CREATE TABLE documents (
                        id VARCHAR(36) PRIMARY KEY,
                        filename VARCHAR(512) NOT NULL,
                        storage_path TEXT NOT NULL,
                        content_type VARCHAR(255) NOT NULL,
                        size_bytes INTEGER NOT NULL,
                        status VARCHAR(20) NOT NULL DEFAULT 'uploaded',
                        page_count INTEGER,
                        chunk_count INTEGER NOT NULL DEFAULT 0,
                        document_metadata JSON NOT NULL,
                        created_at DATETIME NOT NULL,
                        updated_at DATETIME NOT NULL
                    )
                    """
                )
                connection.exec_driver_sql(
                    """
                    CREATE TABLE pipelines (
                        id VARCHAR(128) PRIMARY KEY,
                        name VARCHAR(255) NOT NULL,
                        schema_version VARCHAR(16) NOT NULL,
                        revision INTEGER NOT NULL,
                        definition JSON NOT NULL,
                        created_at DATETIME NOT NULL,
                        updated_at DATETIME NOT NULL
                    )
                    """
                )

            init_db(legacy_engine)

            for table_name in ("documents", "pipelines"):
                columns = {
                    column["name"]
                    for column in inspect(legacy_engine).get_columns(table_name)
                }
                self.assertIn("project_id", columns)
            self.assertIn("projects", inspect(legacy_engine).get_table_names())
        finally:
            legacy_engine.dispose()

    def test_enforces_pipeline_reference_for_execution(self) -> None:
        with Session(self.engine) as session:
            session.add(Execution(pipeline_id="missing-pipeline"))
            with self.assertRaises(IntegrityError):
                session.commit()


if __name__ == "__main__":
    unittest.main()
