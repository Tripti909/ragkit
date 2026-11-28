import base64
import hashlib
import hmac
import json
import time

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import SecretStr

from app.settings import Settings, get_settings

_bearer_scheme = HTTPBearer(auto_error=False)
_TOKEN_ISSUER = "ragkit-demo"


def demo_auth_is_configured(settings: Settings) -> bool:
    return (
        settings.demo_access_password is not None
        and settings.demo_token_secret is not None
    )


def verify_demo_password(candidate: SecretStr, expected: SecretStr) -> bool:
    candidate_digest = hashlib.sha256(
        candidate.get_secret_value().encode("utf-8")
    ).digest()
    expected_digest = hashlib.sha256(
        expected.get_secret_value().encode("utf-8")
    ).digest()
    return hmac.compare_digest(candidate_digest, expected_digest)


def issue_demo_token(secret: SecretStr, ttl_seconds: int) -> str:
    payload = {
        "exp": int(time.time()) + ttl_seconds,
        "iss": _TOKEN_ISSUER,
    }
    encoded_payload = _encode_segment(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signature = hmac.new(
        secret.get_secret_value().encode("utf-8"),
        encoded_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{encoded_payload}.{_encode_segment(signature)}"


def verify_demo_token(token: str, secret: SecretStr) -> bool:
    if len(token) > 2048:
        return False
    try:
        encoded_payload, encoded_signature = token.split(".", maxsplit=1)
        provided_signature = _decode_segment(encoded_signature)
        payload_bytes = _decode_segment(encoded_payload)
        payload = json.loads(payload_bytes)
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return False

    expected_signature = hmac.new(
        secret.get_secret_value().encode("utf-8"),
        encoded_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    if not hmac.compare_digest(provided_signature, expected_signature):
        return False

    expiration = payload.get("exp") if isinstance(payload, dict) else None
    return (
        isinstance(expiration, int)
        and not isinstance(expiration, bool)
        and expiration > int(time.time())
        and payload.get("iss") == _TOKEN_ISSUER
    )


def require_demo_access(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> None:
    token_secret = settings.demo_token_secret
    if not demo_auth_is_configured(settings) or token_secret is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Demo API access has not been configured.",
        )
    if (
        credentials is None
        or credentials.scheme.lower() != "bearer"
        or not verify_demo_token(
            credentials.credentials,
            token_secret,
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid demo access token is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _encode_segment(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _decode_segment(value: str) -> bytes:
    allowed_characters = (
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    )
    if not value or any(character not in allowed_characters for character in value):
        raise ValueError("Invalid token segment.")
    padding = "=" * (-len(value) % 4)
    return base64.b64decode(
        f"{value}{padding}",
        altchars=b"-_",
        validate=True,
    )
