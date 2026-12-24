"""Provider selection and the one call public endpoints make."""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Callable

from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ImproperlyConfigured

from core.integrations.captcha.base import CaptchaFailed, CaptchaVerifier
from core.integrations.captcha.fake import FakeCaptchaVerifier
from core.integrations.captcha.turnstile import TurnstileVerifier

_VERIFIERS: dict[str, Callable[[], CaptchaVerifier]] = {
    "turnstile": TurnstileVerifier,
    "fake": FakeCaptchaVerifier,
}

# How long Cloudflare accepts a Turnstile token, and so how long a claim on one must last.
TOKEN_LIFETIME_SECONDS = 300


def get_verifier() -> CaptchaVerifier:
    name = settings.CAPTCHA_PROVIDER
    if name not in _VERIFIERS:
        raise ImproperlyConfigured(f"Unknown CAPTCHA_PROVIDER {name!r}.")
    return _VERIFIERS[name]()


def captcha_idempotency_key(
    *, tenant_id: uuid.UUID, client_key: str, fingerprint: str
) -> uuid.UUID:
    """Siteverify's own ``idempotency_key``: per school, client ``Idempotency-Key`` and body.

    Bound to the body because a spent token is accepted again under the same key.
    """
    return uuid.uuid5(tenant_id, f"{client_key}:{fingerprint}")


def _claim_token(token: str, idempotency_key: uuid.UUID) -> None:
    """Bind ``token`` to the first key that presents it; another key raises ``CaptchaFailed``.

    Ours because the provider's duplicate detection is eventually consistent. ``cache.add`` is
    atomic (Redis ``SET NX``), so of concurrent requests one claims.
    """
    claim = f"captcha:redeemed:{hashlib.sha256(token.encode()).hexdigest()}"
    owner = str(idempotency_key)
    if not cache.add(claim, owner, timeout=TOKEN_LIFETIME_SECONDS) and cache.get(claim) != owner:
        raise CaptchaFailed()


def require_captcha(
    *,
    token: str | None,
    remote_ip: str | None,
    expected_hosts: set[str],
    expected_action: str,
    idempotency_key: uuid.UUID,
) -> None:
    """Raise ``CaptchaFailed`` unless the token verifies for this site and this action.

    A token minted on another hostname or for another form is refused even when genuine, so a
    token solved on an attacker's own page cannot be replayed against ours.
    """
    if not token:
        raise CaptchaFailed()
    verifier = get_verifier()
    if verifier.single_use_tokens:
        _claim_token(token, idempotency_key)
    result = verifier.verify(token=token, remote_ip=remote_ip, idempotency_key=idempotency_key)
    if not result.ok:
        raise CaptchaFailed()
    if result.hostname not in expected_hosts or result.action != expected_action:
        raise CaptchaFailed()
