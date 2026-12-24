"""Provider selection and the one call public endpoints make."""

from __future__ import annotations

import uuid
from collections.abc import Callable

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

from core.integrations.captcha.base import CaptchaFailed, CaptchaVerifier
from core.integrations.captcha.fake import FakeCaptchaVerifier
from core.integrations.captcha.turnstile import TurnstileVerifier

_VERIFIERS: dict[str, Callable[[], CaptchaVerifier]] = {
    "turnstile": TurnstileVerifier,
    "fake": FakeCaptchaVerifier,
}


def get_verifier() -> CaptchaVerifier:
    name = settings.CAPTCHA_PROVIDER
    if name not in _VERIFIERS:
        raise ImproperlyConfigured(f"Unknown CAPTCHA_PROVIDER {name!r}.")
    return _VERIFIERS[name]()


def captcha_idempotency_key(
    *, tenant_id: uuid.UUID, client_key: str, fingerprint: str
) -> uuid.UUID:
    """Siteverify's own ``idempotency_key``: per school, client ``Idempotency-Key`` and body.

    Bound to the body because the provider accepts a spent token again under the same key.
    """
    return uuid.uuid5(tenant_id, f"{client_key}:{fingerprint}")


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
    result = verifier.verify(token=token, remote_ip=remote_ip, idempotency_key=idempotency_key)
    if not result.ok:
        raise CaptchaFailed()
    if result.hostname not in expected_hosts or result.action != expected_action:
        raise CaptchaFailed()
