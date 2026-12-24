"""The provider-agnostic CAPTCHA interface (ADR-0041).

Public write endpoints call ``registry.require_captcha``; nothing else in the codebase knows
which provider verifies the token. A failed or unreachable verification always counts as a
refusal: the verifier never raises for a provider fault.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol

from core.api.exceptions import DomainRuleViolation

# Cloudflare's documented maximum for a Turnstile token. Longer is never genuine.
MAX_TOKEN_LENGTH = 2048


class CaptchaFailed(DomainRuleViolation):
    """The CAPTCHA token was missing, invalid, spent, or issued for another site or action."""

    status_code = 400
    default_detail = "Could not verify that you are human. Please try again."
    default_code = "captcha_failed"


@dataclass(frozen=True)
class CaptchaResult:
    ok: bool
    error_codes: tuple[str, ...] = ()
    hostname: str | None = None
    action: str | None = None


class CaptchaVerifier(Protocol):
    provider: str
    # Whether `registry.require_captcha` claims the token for one idempotency key.
    single_use_tokens: bool

    def verify(
        self, *, token: str, remote_ip: str | None, idempotency_key: uuid.UUID
    ) -> CaptchaResult: ...
