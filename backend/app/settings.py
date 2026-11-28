from functools import lru_cache
from pathlib import Path

from pydantic import AliasChoices, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "sqlite:///./data/ragkit.db"
    chroma_persist_directory: Path = Path("data/chroma")
    chroma_collection_name: str = "ragkit_documents"
    gemini_api_key: SecretStr | None = None
    demo_access_password: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("RAGKIT_DEMO_PASSWORD", "DEMO_ACCESS_PASSWORD"),
    )
    demo_token_secret: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("RAGKIT_DEMO_TOKEN_SECRET", "DEMO_TOKEN_SECRET"),
    )
    demo_token_ttl_seconds: int = Field(default=14_400, ge=300, le=86_400)
    gemini_model: str = "gemini-2.5-flash"
    gemini_embedding_model: str = "gemini-embedding-001"
    upload_directory: Path = Path("data/uploads")
    max_upload_size_bytes: int = Field(default=20 * 1024 * 1024, gt=0)
    chunk_size_chars: int = Field(default=1000, gt=0)
    chunk_overlap_chars: int = Field(default=150, ge=0)
    embedding_batch_size: int = Field(default=64, gt=0)
    retrieval_top_k: int = Field(default=5, ge=1, le=10)
    minimum_similarity_score: float = Field(default=0.35, ge=-1, le=1)
    cors_origins: list[str] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
    )

    @model_validator(mode="after")
    def validate_chunking_settings(self) -> "Settings":
        if self.chunk_overlap_chars >= self.chunk_size_chars:
            raise ValueError("chunk_overlap_chars must be less than chunk_size_chars")
        if (self.demo_access_password is None) != (self.demo_token_secret is None):
            raise ValueError(
                "demo_access_password and demo_token_secret must be configured together"
            )
        if (
            self.demo_access_password is not None
            and len(self.demo_access_password.get_secret_value()) < 16
        ):
            raise ValueError("demo_access_password must contain at least 16 characters")
        if (
            self.demo_token_secret is not None
            and len(self.demo_token_secret.get_secret_value()) < 32
        ):
            raise ValueError("demo_token_secret must contain at least 32 characters")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
