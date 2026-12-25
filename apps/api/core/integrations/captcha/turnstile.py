"""Cloudflare Turnstile's server-side verification ("siteverify").

Stdlib ``http.client``, as ``website_cms.tasks`` does: the API has no other HTTP client. Any
transport or parsing fault is an ``internal-error`` result, never an exception and never a
pass, so a Cloudflare outage blocks public forms instead of opening them to spam.
"""

from __future__ import annotations

import http.client
import json
import logging
import uuid
from typing import Any
from urllib.parse import urlsplit

from django.conf import settings

from core.integrations.captcha.base import MAX_TOKEN_LENGTH, CaptchaResult

logger = logging.getLogger(__name__)

INTERNAL_ERROR = CaptchaResult(ok=False, error_codes=("internal-error",))


def _post_json(url: str, payload: dict[str, str], timeout: float) -> dict[str, Any]:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("TURNSTILE_VERIFY_URL must be an absolute http(s) URL.")
    connection_class = (
        http.client.HTTPSConnection if parts.scheme == "https" else http.client.HTTPConnection
    )
    connection = connection_class(parts.hostname, parts.port, timeout=timeout)
    try:
        connection.request(
            "POST",
            parts.path or "/",
            body=json.dumps(payload),
            headers={"Content-Type": "application/json", "User-Agent": "schoolhub-api/captcha"},
        )
        response = connection.getresponse()
        raw = response.read()
        if response.status != 200:
            raise OSError(f"siteverify answered {response.status}")
    finally:
        connection.close()
    body = json.loads(raw)
    if not isinstance(body, dict):
        raise ValueError("siteverify did not answer with a JSON object.")
    return body


def _optional_str(value: object) -> str | None:
    return value if isinstance(value, str) else None


class TurnstileVerifier:
    provider = "turnstile"
    single_use_tokens = True

    def verify(
        self, *, token: str, remote_ip: str | None, idempotency_key: uuid.UUID
    ) -> CaptchaResult:
        if len(token) > MAX_TOKEN_LENGTH:
            return CaptchaResult(ok=False, error_codes=("invalid-input-response",))
        payload = {
            "secret": settings.TURNSTILE_SECRET_KEY,
            "response": token,
            "idempotency_key": str(idempotency_key),
        }
        if remote_ip:
            payload["remoteip"] = remote_ip
        try:
            body = _post_json(
                settings.TURNSTILE_VERIFY_URL, payload, settings.CAPTCHA_TIMEOUT_SECONDS
            )
        except OSError, http.client.HTTPException, ValueError:
            logger.warning("Turnstile siteverify failed", exc_info=True)
            return INTERNAL_ERROR
        codes = body.get("error-codes")
        return CaptchaResult(
            ok=body.get("success") is True,
            error_codes=tuple(str(c) for c in codes) if isinstance(codes, list) else (),
            hostname=_optional_str(body.get("hostname")),
            action=_optional_str(body.get("action")),
        )
