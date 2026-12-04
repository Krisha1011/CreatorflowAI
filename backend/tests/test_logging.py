"""Login codes and secrets in query strings never reach the logs."""

import logging

import pytest

from app.core.logging import RedactQueryFilter, configure_logging, redact_query

CALLBACK = "/api/v1/integrations/instagram/callback?code=AQIt7M4imp&state=eyJ3Ijoi.b1189a"


def test_redact_query_blanks_only_secret_values() -> None:
    assert redact_query(CALLBACK) == (
        "/api/v1/integrations/instagram/callback?code=[redacted]&state=[redacted]"
    )
    assert (
        redact_query("/x?page=2&statement=ok&Token=abc")
        == "/x?page=2&statement=ok&Token=[redacted]"
    )
    assert redact_query("/api/v1/me") == "/api/v1/me"


def test_uvicorn_access_lines_are_redacted(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging("INFO")
    access = logging.getLogger("uvicorn.access")
    assert sum(isinstance(f, RedactQueryFilter) for f in access.filters) == 1
    configure_logging("INFO")  # configuring again doesn't stack filters
    assert sum(isinstance(f, RedactQueryFilter) for f in access.filters) == 1

    # The shape uvicorn uses: '%s - "%s %s HTTP/%s" %d' with the full path in the args.
    record = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        __file__,
        1,
        '%s - "%s %s HTTP/%s" %d',
        ("172.18.0.10:53218", "GET", CALLBACK, "1.1", 303),
        None,
    )
    assert access.filter(record)
    line = record.getMessage()
    assert "AQIt7M4imp" not in line and "eyJ3Ijoi" not in line
    assert "callback?code=[redacted]&state=[redacted]" in line

    # Anything else logged through the root handler is redacted too.
    logging.getLogger("app.test").info("fetching %s", CALLBACK)
    out = capsys.readouterr().out
    assert "AQIt7M4imp" not in out and "code=[redacted]" in out
