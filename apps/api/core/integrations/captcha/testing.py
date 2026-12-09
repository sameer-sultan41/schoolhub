"""Test support: build tokens the fake verifier accepts (``CAPTCHA_PROVIDER = "fake"``)."""

from __future__ import annotations

from core.integrations.captcha.fake import ACCEPT_PREFIX


def fake_captcha_token(action: str, host: str) -> str:
    """A token the fake verifies, reporting ``action`` and ``host`` as the widget's scope."""
    return f"{ACCEPT_PREFIX}{action}@{host}"
