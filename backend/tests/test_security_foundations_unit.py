"""Pure-Python unit tests for upload security, sliding-window rate limiting, and audit redaction."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from uuid import uuid4

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.audit import record_audit_event  # noqa: E402
from app.core.exceptions import AppError  # noqa: E402
from app.core.rate_limiter import SlidingWindowRateLimiter  # noqa: E402
from app.core.upload_security import sanitize_filename, validate_pdf_upload  # noqa: E402


class TestSecurityFoundations(unittest.TestCase):
    def test_sanitize_filename_blocks_path_traversal_and_non_pdf(self) -> None:
        for bad_name in ("../secret.pdf", "dir/file.pdf", "dir\\file.pdf", "bad\x00.pdf", "script.exe"):
            with self.subTest(bad_name=bad_name):
                with self.assertRaises(AppError):
                    sanitize_filename(bad_name)

        self.assertEqual(sanitize_filename("Doyle Science 2018.pdf"), "Doyle_Science_2018.pdf")

    def test_validate_pdf_upload_enforces_magic_bytes_size_and_path_confinement(self) -> None:
        pid = uuid4()
        # Reject executable spoofed as application/pdf
        with self.assertRaises(AppError) as ctx_magic:
            validate_pdf_upload(
                filename="paper.pdf",
                content_type="application/pdf",
                payload=b"<script>alert(1)</script>",
                project_id=pid,
            )
        self.assertEqual(ctx_magic.exception.code, "INVALID_FILE_SIGNATURE")

        # Reject wrong MIME type
        with self.assertRaises(AppError) as ctx_mime:
            validate_pdf_upload(
                filename="paper.pdf",
                content_type="text/html",
                payload=b"%PDF-1.7\nbody",
                project_id=pid,
            )
        self.assertEqual(ctx_mime.exception.code, "UNSUPPORTED_MEDIA_TYPE")

        # Reject oversized file
        with self.assertRaises(AppError) as ctx_size:
            validate_pdf_upload(
                filename="paper.pdf",
                content_type="application/pdf",
                payload=b"%PDF-1.7" + b"0" * 1024,
                project_id=pid,
                max_size_bytes=128,
            )
        self.assertEqual(ctx_size.exception.code, "PAYLOAD_TOO_LARGE")

        # Valid PDF passes with SHA-256 and confined path
        valid = validate_pdf_upload(
            filename="buchwald_2018.pdf",
            content_type="application/pdf; charset=binary",
            payload=b"%PDF-1.7\n%valid-content",
            project_id=pid,
        )
        self.assertEqual(len(valid.sha256), 64)
        self.assertTrue(valid.storage_relative_path.startswith(f"{pid}/"))
        self.assertTrue(valid.storage_relative_path.endswith("_buchwald_2018.pdf"))

    def test_audit_event_redacts_sensitive_credentials_in_reason(self) -> None:
        event = record_audit_event(
            action="auth.token_verify",
            outcome="denied",
            actor_user_id=None,
            resource_type="endpoint",
            resource_id="/api/v1/projects",
            client_ip="198.51.100.10",
            reason="Rejected Bearer super.secret.jwt token with password=MySecret123",
        )
        self.assertEqual(event["outcome"], "denied")
        self.assertNotIn("super.secret.jwt", event["reason"])
        self.assertNotIn("MySecret123", event["reason"])
        self.assertIn("Bearer [REDACTED]", event["reason"])
        self.assertIn("password=[REDACTED]", event["reason"])

    def test_sliding_window_rate_limiter_enforces_quota_and_resets(self) -> None:
        limiter = SlidingWindowRateLimiter(window_seconds=60.0)
        key = "auth:127.0.0.1:/api/v1/auth/login"
        for i in range(3):
            allowed, retry = limiter.check(key, limit=3, now=100.0 + i)
            self.assertTrue(allowed)
            self.assertEqual(retry, 0)

        blocked, retry_after = limiter.check(key, limit=3, now=110.0)
        self.assertFalse(blocked)
        self.assertGreaterEqual(retry_after, 1)

        # Once the 60s window expires, requests are allowed again.
        allowed_after_window, _ = limiter.check(key, limit=3, now=161.0)
        self.assertTrue(allowed_after_window)


if __name__ == "__main__":
    unittest.main()
