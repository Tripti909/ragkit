from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import Field, SecretStr

from app.schemas.pipeline import PipelineModel
from app.security import demo_auth_is_configured, issue_demo_token, verify_demo_password
from app.settings import Settings, get_settings

router = APIRouter(prefix="/auth", tags=["authentication"])


class DemoAccessRequest(PipelineModel):
    passphrase: SecretStr = Field(min_length=1, max_length=1024)


class DemoAccessResponse(PipelineModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


@router.post("/token", response_model=DemoAccessResponse)
def create_demo_access_token(
    request: DemoAccessRequest,
    settings: Settings = Depends(get_settings),
) -> DemoAccessResponse:
    if not demo_auth_is_configured(settings):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Demo API access has not been configured.",
        )

    if settings.demo_access_password is None or settings.demo_token_secret is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Demo API access has not been configured.",
        )

    if not verify_demo_password(request.passphrase, settings.demo_access_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="The demo passphrase is incorrect.",
        )

    return DemoAccessResponse(
        access_token=issue_demo_token(
            settings.demo_token_secret,
            settings.demo_token_ttl_seconds,
        ),
        expires_in=settings.demo_token_ttl_seconds,
    )
