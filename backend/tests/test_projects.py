import tempfile
import unittest
from pathlib import Path

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from app.database import create_database_engine, init_db
from app.models import Document, Pipeline, Project, SHARED_DEMO_PROJECT_ID
from app.routers.projects import (
    create_project,
    delete_project,
    get_project,
    list_projects,
    update_project,
)
from app.schemas.projects import ProjectCreate, ProjectUpdate


class ProjectRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory()
        database_url = URL.create(
            "sqlite+pysqlite",
            database=str(Path(self.temp_directory.name) / "ragkit.db"),
        )
        self.engine = create_database_engine(str(database_url))
        init_db(self.engine)
        self.db = Session(self.engine)

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self.temp_directory.cleanup()

    def test_project_crud_and_resource_counts(self) -> None:
        project = create_project(
            ProjectCreate(name="  Hackathon  ", description="  RAG project  "),
            self.db,
        )
        self.db.add_all(
            [
                Document(
                    project_id=project.id,
                    filename="guide.pdf",
                    storage_path="guide.pdf",
                    content_type="application/pdf",
                    size_bytes=100,
                ),
                Pipeline(
                    id="support-rag",
                    project_id=project.id,
                    name="Support RAG",
                    schema_version="1.0",
                    revision=1,
                    definition={"id": "support-rag"},
                ),
            ]
        )
        self.db.commit()

        updated = update_project(
            project.id,
            ProjectUpdate(description=None),
            self.db,
        )

        self.assertEqual(project.name, "Hackathon")
        self.assertEqual(project.description, "RAG project")
        self.assertIsNone(updated.description)
        self.assertEqual(updated.document_count, 1)
        self.assertEqual(updated.pipeline_count, 1)
        self.assertEqual(get_project(project.id, self.db).id, project.id)
        project_ids = {item.id for item in list_projects(self.db)}
        self.assertIn(project.id, project_ids)
        self.assertIn(SHARED_DEMO_PROJECT_ID, project_ids)

    def test_project_delete_conflict_then_succeeds_after_resources_removed(self) -> None:
        project = Project(name="Hackathon")
        self.db.add(project)
        self.db.flush()
        document = Document(
            project_id=project.id,
            filename="guide.pdf",
            storage_path="guide.pdf",
            content_type="application/pdf",
            size_bytes=100,
        )
        self.db.add(document)
        self.db.commit()

        with self.assertRaises(HTTPException) as raised:
            delete_project(project.id, self.db)

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(raised.exception.detail["documentCount"], 1)
        self.assertIsNotNone(self.db.get(Project, project.id))

        self.db.delete(document)
        self.db.commit()
        response = delete_project(project.id, self.db)

        self.assertEqual(response.status_code, 204)
        self.assertIsNone(self.db.get(Project, project.id))

    def test_update_requires_at_least_one_field(self) -> None:
        with self.assertRaises(ValidationError):
            ProjectUpdate()

    def test_seeded_shared_demo_project_cannot_be_deleted(self) -> None:
        response = get_project(SHARED_DEMO_PROJECT_ID, self.db)

        self.assertEqual(response.name, "RagKit Shared Demo")
        with self.assertRaises(HTTPException) as raised:
            delete_project(SHARED_DEMO_PROJECT_ID, self.db)
        self.assertEqual(raised.exception.status_code, 409)


if __name__ == "__main__":
    unittest.main()
