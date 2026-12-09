"""A fake verifier for dev, tests and the live E2E lane. Production settings refuse it.

The token is the script, and it carries the scope a real verification would report, so
``registry.require_captcha`` runs the same success, hostname and action checks as for
Turnstile:

- ``pass:<action>@<host>`` verifies, reporting that action and hostname.
- ``spent`` fails as an already-used token does (``timeout-or-duplicate``).
- anything else, a bare ``pass`` included, fails as an invalid token.
  A bare ``pass`` is refused so that no fake token can skip the scope checks.

Tests build tokens with ``core.integrations.captcha.testing.fake_captcha_token``.
"""

from __future__ import annotations

import uuid

from core.integrations.captcha.base import CaptchaResult

ACCEPT_PREFIX = "pass:"
SPENT = "spent"


class FakeCaptchaVerifier:
    provider = "fake"

    def verify(
        self, *, token: str, remote_ip: str | None, idempotency_key: uuid.UUID
    ) -> CaptchaResult:
        if token.startswith(ACCEPT_PREFIX):
            action, _, host = token.removeprefix(ACCEPT_PREFIX).partition("@")
            if action and host:
                return CaptchaResult(ok=True, hostname=host, action=action)
        if token == SPENT:
            return CaptchaResult(ok=False, error_codes=("timeout-or-duplicate",))
        return CaptchaResult(ok=False, error_codes=("invalid-input-response",))
