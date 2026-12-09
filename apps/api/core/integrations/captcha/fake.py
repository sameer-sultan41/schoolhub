"""A fake verifier for dev and tests. Production settings refuse it.

The token is the script: ``pass`` verifies, ``spent`` fails as an already-used token does, and
anything else fails as an invalid one. It reports no hostname or action, so
``registry.require_captcha`` skips those two checks for it; the fake cannot know the expected
values, and the real adapter's checks are tested against the Turnstile adapter instead.
"""

from __future__ import annotations

import uuid

from core.integrations.captcha.base import CaptchaResult

ACCEPTED = "pass"
SPENT = "spent"


class FakeCaptchaVerifier:
    provider = "fake"

    def verify(
        self, *, token: str, remote_ip: str | None, idempotency_key: uuid.UUID
    ) -> CaptchaResult:
        if token == ACCEPTED:
            return CaptchaResult(ok=True)
        if token == SPENT:
            return CaptchaResult(ok=False, error_codes=("timeout-or-duplicate",))
        return CaptchaResult(ok=False, error_codes=("invalid-input-response",))
