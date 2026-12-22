import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings
from app.main import app


@pytest.mark.parametrize("env", [None, "", "staging", "production"])
def test_mock_startup_rejected(monkeypatch, env):
    monkeypatch.setenv("WEB_ORIGIN", "https://relay.test")
    if env is None:
        monkeypatch.delenv("APP_ENV")
    else:
        monkeypatch.setenv("APP_ENV", env)
    with pytest.raises(ValidationError):
        with TestClient(app):
            pytest.fail("Unsafe configuration started")


def test_explicit_environment():
    settings = Settings()
    assert (settings.app_env, settings.otp_provider) == ("development", "mock")
    assert (settings.access_token_minutes, settings.refresh_idle_days, settings.session_max_days) == (10, 30, 90)
    assert Settings(app_env="production", otp_provider="disabled", web_origin="https://relay.test").otp_provider == "disabled"


def test_environment_required_even_with_provider_disabled(monkeypatch):
    monkeypatch.delenv("APP_ENV")
    with pytest.raises(ValidationError):
        Settings(otp_provider="disabled")


def test_secret_validation():
    with pytest.raises(ValidationError):
        Settings(jwt_signing_secret="short")
    with pytest.raises(ValidationError):
        Settings(jwt_signing_secret=Settings().otp_secret)
    with pytest.raises(ValidationError):
        Settings(refresh_idle_days=100)


def test_production_requires_https_origin():
    with pytest.raises(ValidationError):
        Settings(app_env="production", otp_provider="disabled", web_origin="http://relay.test")
