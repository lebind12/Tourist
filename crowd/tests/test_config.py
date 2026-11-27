import pytest

from tourist_crowd.config import load


def test_load_uses_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CROWD_QUEUE_INTERNAL_URL", raising=False)
    monkeypatch.delenv("CROWD_MAX_WAITING", raising=False)
    monkeypatch.delenv("CROWD_MAX_CONCURRENT_ACTIONS", raising=False)

    config = load()

    assert config.queue_internal_url == "http://localhost:8081/internal/queue"
    assert config.max_waiting == 1500
    assert config.max_concurrent_actions == 50


def test_load_reads_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CROWD_QUEUE_INTERNAL_URL", "http://queue:8081/internal/queue")
    monkeypatch.setenv("CROWD_MAX_WAITING", "300")
    monkeypatch.setenv("CROWD_MAX_CONCURRENT_ACTIONS", "25")

    config = load()

    assert config.queue_internal_url == "http://queue:8081/internal/queue"
    assert config.max_waiting == 300
    assert config.max_concurrent_actions == 25


def test_load_rejects_non_positive(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CROWD_MAX_WAITING", "0")

    with pytest.raises(ValueError):
        load()


def test_load_rejects_non_integer(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CROWD_MAX_WAITING", "abc")

    with pytest.raises(ValueError, match="CROWD_MAX_WAITING"):
        load()


def test_load_rejects_empty_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CROWD_QUEUE_INTERNAL_URL", "")

    with pytest.raises(ValueError, match="CROWD_QUEUE_INTERNAL_URL"):
        load()
