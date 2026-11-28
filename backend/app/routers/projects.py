import logging
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Document, Pipeline, Project, SHARED_DEMO_PROJECT_ID
from app.schemas.projects import ProjectCreate, ProjectResponse, ProjectUpdate

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/projects", tags=["projects"])


@router.post("", response_model=ProjectResponse, status_code=201)
def create_project(
    request: ProjectCreate,
    db: Session = Depends(get_db),
) -> ProjectResponse:
    project = Project(
        id=str(uuid4()),
        name=request.name,
        description=request.description,
    )
    db.add(project)
    try:
        db.commit()
        db.refresh(project)
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not create project")
        raise HTTPException(
            status_code=500,
            detail="The project could not be created.",
        ) from exc
    return _project_response(db, project)


@router.get("", response_model=list[ProjectResponse])
def list_projects(db: Session = Depends(get_db)) -> list[ProjectResponse]:
    projects = db.scalars(select(Project).order_by(Project.created_at.desc())).all()
    return [_project_response(db, project) for project in projects]


@router.get("/{project_id}", response_model=ProjectResponse)
def get_project(
    project_id: str,
    db: Session = Depends(get_db),
) -> ProjectResponse:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project was not found.")
    return _project_response(db, project)


@router.patch("/{project_id}", response_model=ProjectResponse)
def update_project(
    project_id: str,
    request: ProjectUpdate,
    db: Session = Depends(get_db),
) -> ProjectResponse:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project was not found.")

    for field, value in request.model_dump(exclude_unset=True).items():
        setattr(project, field, value)
    try:
        db.commit()
        db.refresh(project)
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not update project %s", project_id)
        raise HTTPException(
            status_code=500,
            detail="The project could not be updated.",
        ) from exc
    return _project_response(db, project)


@router.delete("/{project_id}", status_code=204)
def delete_project(project_id: str, db: Session = Depends(get_db)) -> Response:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project was not found.")
    if project_id == SHARED_DEMO_PROJECT_ID:
        raise HTTPException(
            status_code=409,
            detail="The shared demo project cannot be deleted.",
        )

    document_count = db.scalar(
        select(func.count()).select_from(Document).where(
            Document.project_id == project_id
        )
    )
    pipeline_count = db.scalar(
        select(func.count()).select_from(Pipeline).where(
            Pipeline.project_id == project_id
        )
    )
    if document_count or pipeline_count:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Delete the project's documents and pipelines before deleting the project.",
                "documentCount": document_count,
                "pipelineCount": pipeline_count,
            },
        )

    db.delete(project)
    try:
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not delete project %s", project_id)
        raise HTTPException(
            status_code=500,
            detail="The project could not be deleted.",
        ) from exc
    return Response(status_code=204)


def _project_response(db: Session, project: Project) -> ProjectResponse:
    document_count = db.scalar(
        select(func.count()).select_from(Document).where(
            Document.project_id == project.id
        )
    )
    pipeline_count = db.scalar(
        select(func.count()).select_from(Pipeline).where(
            Pipeline.project_id == project.id
        )
    )
    return ProjectResponse(
        id=project.id,
        name=project.name,
        description=project.description,
        document_count=document_count,
        pipeline_count=pipeline_count,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )
