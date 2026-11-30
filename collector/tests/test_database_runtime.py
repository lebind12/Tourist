import pytest
from typer.testing import CliRunner

from tourist_collector.cli import app
from tourist_collector.load.db import DbSettings


def test_database_settings_fail_without_explicit_environment_or_credentials(tmp_path, monkeypatch):
    monkeypatch.setenv("TOURIST_RUNTIME_DIR", str(tmp_path))
    monkeypatch.delenv("TOURIST_PG_HOST", raising=False)

    with pytest.raises(ValueError, match="collector-publish.env"):
        DbSettings.load()


@pytest.mark.parametrize("command", [["sample", "load"], ["generate"], ["generate-reviews"], ["daily", "roll"]])
def test_demo_commands_do_not_inherit_runtime_settings(monkeypatch, command):
    monkeypatch.delenv("TOURIST_TEST_PG_PORT", raising=False)
    monkeypatch.setattr(DbSettings, "load", lambda: pytest.fail("sample selected the runtime database"))

    result = CliRunner().invoke(app, command)
    assert result.exit_code == 1
    assert "TOURIST_TEST_PG_PORT" in result.output
