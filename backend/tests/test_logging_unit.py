"""Unit tests for structured logging and credential redaction (stdlib unittest + pytest compatible)."""

from __future__ import annotations

import json
import logging
import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.logging import StructuredJsonFormatter, redact_sensitive_text, request_id_ctx  # noqa: E402


class TestStructuredLogging(unittest.TestCase):
    def test_redacts_bearer_tokens_and_postgres_passwords(self) -> None:
        dummy_key = "AIza" + "DummySecretValue"
        raw = (
            "Auth header Bearer abc123.def456.ghi789 failed for "
            "postgresql+psycopg://postgres:SuperSecret99@db.local:5432/postgres "
            f"with api_key={dummy_key}"
        )
        redacted = redact_sensitive_text(raw)
        self.assertNotIn("abc123", redacted)
        self.assertNotIn("SuperSecret99", redacted)
        self.assertNotIn(dummy_key, redacted)
        self.assertIn("Bearer [REDACTED]", redacted)
        self.assertIn("postgres:[REDACTED]@db.local", redacted)
        self.assertIn("api_key=[REDACTED]", redacted)

    def test_json_formatter_outputs_valid_json_with_correlation_fields(self) -> None:
        formatter = StructuredJsonFormatter(
            service_name="labgenius-backend",
            environment="test",
        )
        token = request_id_ctx.set("req-1234")
        try:
            record = logging.LogRecord(
                name="labgenius.http",
                level=logging.INFO,
                pathname=__file__,
                lineno=42,
                msg="http_request Bearer secret-token",
                args=(),
                exc_info=None,
            )
            record.method = "GET"
            record.path = "/api/v1/health"
            record.status_code = 200
            record.duration_ms = 3
            rendered = formatter.format(record)
        finally:
            request_id_ctx.reset(token)

        parsed = json.loads(rendered)
        self.assertEqual(parsed["service"], "labgenius-backend")
        self.assertEqual(parsed["environment"], "test")
        self.assertEqual(parsed["request_id"], "req-1234")
        self.assertEqual(parsed["method"], "GET")
        self.assertEqual(parsed["path"], "/api/v1/health")
        self.assertEqual(parsed["status_code"], 200)
        self.assertNotIn("secret-token", parsed["message"])


if __name__ == "__main__":
    unittest.main()
