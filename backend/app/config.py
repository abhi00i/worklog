import os
from datetime import date, datetime
from zoneinfo import ZoneInfo

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    jwt_secret: str = Field(min_length=32)
    jwt_expire_minutes: int = 480
    cookie_secure: bool = False
    setup_code: str = ""
    cron_key: str = ""
    groq_api_key: str = ""
    speech_model: str = "whisper-large-v3"
    push_contact: str = os.getenv("RENDER_EXTERNAL_URL") or "mailto:admin@example.com"
    office_timezone: str = "Asia/Kolkata"

    @field_validator("database_url")
    @classmethod
    def use_psycopg(cls, url: str) -> str:
        # hosting providers hand out postgres:// or postgresql:// URLs
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url


settings = Settings()


def office_today() -> date:
    return datetime.now(ZoneInfo(settings.office_timezone)).date()
