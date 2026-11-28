import tempfile
import unittest
from pathlib import Path

from sqlalchemy import inspect
from sqlalchemy.engine import URL
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import create_database_engine, init_db
from app.models import Document, Execution, Pipeline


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
            {"documents", "executions", "pipelines"},
        )

        with Session(self.engine) as session:
            document = Document(
                filename="guide.pdf",
                storage_path="uploads/guide.pdf",
                content_type="application/pdf",
                size_bytes=1024,
            )
            pipeline = Pipeline(
                id="support-rag",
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
            self.assertEqual(stored_document.chunk_count, 0)
            self.assertEqual(stored_execution.trace[0]["nodeId"], "answer")

    def test_enforces_pipeline_reference_for_execution(self) -> None:
        with Session(self.engine) as session:
            session.add(Execution(pipeline_id="missing-pipeline"))
            with self.assertRaises(IntegrityError):
                session.commit()


if __name__ == "__main__":
    unittest.main()
