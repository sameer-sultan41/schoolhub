"""Test support: build tokens the fake verifier accepts (``CAPTCHA_PROVIDER = "fake"``)."""

from __future__ import annotations

from core.integrations.captcha.fake import ACCEPT_PREFIX, SINGLE_USE_SEPARATOR


def fake_captcha_token(action: str, host: str, *, single_use: str = "") -> str:
    """A token the fake verifies, reporting ``action`` and ``host`` as the widget's scope.

    ``single_use`` is a nonce that makes the fake redeem the token once.
    """
    token = f"{ACCEPT_PREFIX}{action}@{host}"
    return f"{token}{SINGLE_USE_SEPARATOR}{single_use}" if single_use else token
