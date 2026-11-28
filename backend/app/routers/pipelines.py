import json
import logging
from collections.abc import Iterator
from datetime import datetime, timezone
from queue import Queue
from threading import Thread
from typing import Any

import chromadb
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import SessionLocal, get_db
from app.models import Execution, Pipeline, Project, SHARED_DEMO_PROJECT_ID
from app.schemas.execution import (
    ExecutionResponse,
    PipelineNodeTrace,
    PipelineRunRequest,
)
from app.schemas.pipeline import PipelineDefinition
from app.services.pipeline_executor import (
    run_pipeline,
    validate_executable_pipeline,
)
from app.settings import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/pipelines", tags=["pipelines"])
executions_router = APIRouter(prefix="/executions", tags=["executions"])


@router.post("/validate")
def validate_pipeline(definition: PipelineDefinition) -> dict[str, object]:
    try:
        execution_order = validate_executable_pipeline(definition)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"valid": True, "executionOrder": execution_order}


@router.post("", response_model=PipelineDefinition)
def save_pipeline(
    definition: PipelineDefinition,
    db: Session = Depends(get_db),
) -> PipelineDefinition:
    try:
        validate_executable_pipeline(definition)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    pipeline = db.get(Pipeline, definition.id)
    if pipeline is not None and "project_id" not in definition.model_fields_set:
        definition.project_id = pipeline.project_id
    elif pipeline is None and definition.project_id is None:
        definition.project_id = SHARED_DEMO_PROJECT_ID
    if (
        definition.project_id is not None
        and db.get(Project, definition.project_id) is None
    ):
        raise HTTPException(status_code=404, detail="Project was not found.")

    if pipeline is None:
        pipeline = Pipeline(
            id=definition.id,
            project_id=definition.project_id,
            name=definition.name,
            schema_version=definition.schema_version,
            revision=definition.revision,
            definition=definition.model_dump(mode="json", by_alias=True),
        )
        db.add(pipeline)
    else:
        pipeline.project_id = definition.project_id
        pipeline.name = definition.name
        pipeline.schema_version = definition.schema_version
        pipeline.revision = definition.revision
        pipeline.definition = definition.model_dump(mode="json", by_alias=True)

    try:
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not save pipeline %s", definition.id)
        raise HTTPException(status_code=500, detail="The pipeline could not be saved.") from exc
    return definition


@router.delete("/{pipeline_id}", status_code=204)
def delete_pipeline(pipeline_id: str, db: Session = Depends(get_db)) -> Response:
    pipeline = db.get(Pipeline, pipeline_id)
    if pipeline is None:
        raise HTTPException(status_code=404, detail="Pipeline was not found.")

    active_execution_count = db.scalar(
        select(func.count())
        .select_from(Execution)
        .where(
            Execution.pipeline_id == pipeline_id,
            Execution.status.in_(("pending", "running")),
        )
    )
    if active_execution_count:
        raise HTTPException(
            status_code=409,
            detail="The pipeline has an active execution and cannot be deleted.",
        )

    try:
        db.execute(delete(Execution).where(Execution.pipeline_id == pipeline_id))
        db.delete(pipeline)
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not delete pipeline %s", pipeline_id)
        raise HTTPException(
            status_code=500,
            detail="The pipeline and its execution history could not be deleted.",
        ) from exc
    return Response(status_code=204)


@router.post("/{pipeline_id}/run", response_model=ExecutionResponse)
def run_saved_pipeline(
    pipeline_id: str,
    request: PipelineRunRequest,
    db: Session = Depends(get_db),
) -> ExecutionResponse:
    pipeline_record = db.get(Pipeline, pipeline_id)
    if pipeline_record is None:
        raise HTTPException(status_code=404, detail="Pipeline was not found.")

    try:
        definition = PipelineDefinition.model_validate(pipeline_record.definition)
        validate_executable_pipeline(definition)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"The saved pipeline is invalid: {exc}",
        ) from exc

    execution = Execution(
        pipeline_id=pipeline_id,
        status="pending",
        input_data=request.inputs,
        trace=[],
    )
    db.add(execution)
    try:
        db.commit()
        db.refresh(execution)
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not create an execution for pipeline %s", pipeline_id)
        raise HTTPException(
            status_code=500,
            detail="The pipeline execution could not be started.",
        ) from exc

    execution.status = "running"
    execution.input_data = request.inputs
    try:
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not mark execution %s as running", execution.id)
        raise HTTPException(
            status_code=500,
            detail="The pipeline execution could not be started.",
        ) from exc

    result = run_pipeline(
        pipeline=definition,
        inputs=request.inputs,
        db=db,
        settings=get_settings(),
    )
    execution.status = result.status
    execution.input_data = result.input_data
    execution.output_data = result.output_data
    execution.trace = result.trace
    execution.error = result.error
    execution.started_at = result.started_at
    execution.completed_at = result.completed_at
    execution.duration_ms = result.duration_ms
    try:
        db.commit()
        db.refresh(execution)
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not persist execution result %s", execution.id)
        raise HTTPException(
            status_code=500,
            detail="The pipeline ran but its execution result could not be saved.",
        ) from exc
    return _execution_response(execution)


@router.post("/{pipeline_id}/run/stream")
def stream_saved_pipeline(
    pipeline_id: str,
    request: PipelineRunRequest,
    db: Session = Depends(get_db),
) -> StreamingResponse:
    pipeline_record = db.get(Pipeline, pipeline_id)
    if pipeline_record is None:
        raise HTTPException(status_code=404, detail="Pipeline was not found.")

    try:
        definition = PipelineDefinition.model_validate(pipeline_record.definition)
        validate_executable_pipeline(definition)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"The saved pipeline is invalid: {exc}",
        ) from exc

    execution = Execution(
        pipeline_id=pipeline_id,
        status="pending",
        input_data=request.inputs,
        trace=[],
    )
    db.add(execution)
    try:
        db.commit()
        db.refresh(execution)
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Could not create an execution for pipeline %s", pipeline_id)
        raise HTTPException(
            status_code=500,
            detail="The pipeline execution could not be started.",
        ) from exc

    return StreamingResponse(
        _stream_execution_events(execution.id, definition, request.inputs),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@executions_router.get("/{execution_id}", response_model=ExecutionResponse)
def get_execution(
    execution_id: str,
    db: Session = Depends(get_db),
) -> ExecutionResponse:
    execution = db.get(Execution, execution_id)
    if execution is None:
        raise HTTPException(status_code=404, detail="Execution was not found.")
    return _execution_response(execution)


def _execution_response(execution: Execution) -> ExecutionResponse:
    return ExecutionResponse(
        id=execution.id,
        pipeline_id=execution.pipeline_id,
        status=execution.status,
        input_data=execution.input_data,
        output_data=execution.output_data,
        trace=[PipelineNodeTrace.model_validate(item) for item in execution.trace],
        error=execution.error,
        started_at=execution.started_at,
        completed_at=execution.completed_at,
        duration_ms=execution.duration_ms,
    )


def _stream_execution_events(
    execution_id: str,
    definition: PipelineDefinition,
    inputs: dict[str, Any],
) -> Iterator[str]:
    events: Queue[tuple[str, dict[str, Any]] | None] = Queue()

    def run_in_background() -> None:
        try:
            with SessionLocal() as run_db:
                execution = run_db.get(Execution, execution_id)
                if execution is None:
                    events.put(("error", {"detail": "Execution was not found."}))
                    return

                started_at = datetime.now(timezone.utc)
                execution.status = "running"
                execution.started_at = started_at
                run_db.commit()
                events.put(
                    (
                        "execution",
                        {"executionId": execution_id, "status": "running"},
                    )
                )

                def persist_node_event(event: dict[str, Any]) -> None:
                    execution.trace = [*execution.trace, event]
                    run_db.commit()
                    events.put(("node", {"executionId": execution_id, **event}))

                try:
                    result = run_pipeline(
                        pipeline=definition,
                        inputs=inputs,
                        db=run_db,
                        settings=get_settings(),
                        on_event=persist_node_event,
                    )
                except (
                    chromadb.errors.ChromaError,
                    SQLAlchemyError,
                    RuntimeError,
                    ValueError,
                    OSError,
                ) as exc:
                    run_db.rollback()
                    execution = run_db.get(Execution, execution_id)
                    if execution is not None:
                        completed_at = datetime.now(timezone.utc)
                        execution.status = "failed"
                        execution.error = str(exc) or type(exc).__name__
                        execution.completed_at = completed_at
                        execution.duration_ms = max(
                            0,
                            round((completed_at - started_at).total_seconds() * 1000),
                        )
                        run_db.commit()
                    logger.exception("Streaming pipeline execution %s failed", execution_id)
                    events.put(
                        (
                            "error",
                            {
                                "executionId": execution_id,
                                "detail": str(exc) or type(exc).__name__,
                            },
                        )
                    )
                    return

                execution.status = result.status
                execution.input_data = result.input_data
                execution.output_data = result.output_data
                execution.trace = result.trace
                execution.error = result.error
                execution.started_at = result.started_at
                execution.completed_at = result.completed_at
                execution.duration_ms = result.duration_ms
                run_db.commit()
                run_db.refresh(execution)
                events.put(
                    (
                        "complete",
                        _execution_response(execution).model_dump(
                            mode="json",
                            by_alias=True,
                        ),
                    )
                )
        except SQLAlchemyError as exc:
            logger.exception("Could not persist streaming execution %s", execution_id)
            events.put(
                (
                    "error",
                    {
                        "executionId": execution_id,
                        "detail": "The execution trace could not be saved.",
                    },
                )
            )
        finally:
            events.put(None)

    Thread(target=run_in_background, daemon=True).start()
    while True:
        item = events.get()
        if item is None:
            break
        event_name, payload = item
        yield f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
