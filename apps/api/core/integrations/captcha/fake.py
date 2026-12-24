"""A fake verifier for dev, tests and the live E2E lane. Production settings refuse it.

The token is the script, and it carries the scope a real verification would report, so
``registry.require_captcha`` runs the same success, hostname and action checks as for
Turnstile:

- ``pass:<action>@<host>`` verifies, reporting that action and hostname.
- ``pass:<action>@<host>#<nonce>`` does the same but is single use, as a Turnstile token is: the
  ``idempotency_key`` that redeemed it gets the same answer again, any other key gets
  ``timeout-or-duplicate``. Without a nonce the token is reusable, because the stand-in widget
  in dev and the live E2E lane emits the same string each time.
- ``spent`` fails as an already-used token does (``timeout-or-duplicate``).
- anything else, a bare ``pass`` included, fails as an invalid token.
  A bare ``pass`` is refused so that no fake token can skip the scope checks.

Tests build tokens with ``core.integrations.captcha.testing.fake_captcha_token``.
"""

from __future__ import annotations

import uuid

from django.core.cache import cache

from core.integrations.captcha.base import CaptchaResult

ACCEPT_PREFIX = "pass:"
SPENT = "spent"
SINGLE_USE_SEPARATOR = "#"


class FakeCaptchaVerifier:
    provider = "fake"
    # The stand-in widget repeats one string; a `#<nonce>` token is redeemed once in `verify`.
    single_use_tokens = False

    def verify(
        self, *, token: str, remote_ip: str | None, idempotency_key: uuid.UUID
    ) -> CaptchaResult:
        if token.startswith(ACCEPT_PREFIX):
            scope, _, nonce = token.removeprefix(ACCEPT_PREFIX).partition(SINGLE_USE_SEPARATOR)
            action, _, host = scope.partition("@")
            if action and host:
                if (
                    nonce
                    and cache.get_or_set(f"captcha-fake:{token}", idempotency_key)
                    != idempotency_key
                ):
                    return CaptchaResult(ok=False, error_codes=("timeout-or-duplicate",))
                return CaptchaResult(ok=True, hostname=host, action=action)
        if token == SPENT:
            return CaptchaResult(ok=False, error_codes=("timeout-or-duplicate",))
        return CaptchaResult(ok=False, error_codes=("invalid-input-response",))
