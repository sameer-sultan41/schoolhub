"""Rotating refresh tokens and ending a user's signed-in sessions.

simplejwt 5.5.1 writes an ``OutstandingToken`` row for every refresh token it issues:
``RefreshToken.for_user`` at login, and ``TokenRefreshSerializer`` calls ``outstand()``
on the rotated token (``ROTATE_REFRESH_TOKENS=True``). Blacklisting a user's outstanding
rows therefore covers the token they hold now, however many times it has rotated
(ADR-0033). Access tokens cannot be blacklisted; they live 15 minutes, and
``JWTAuthentication`` refuses an inactive user on every request.
"""

from __future__ import annotations

import uuid
from typing import Any

from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from core.rbac.models import User


def rotate_refresh_token(raw_token: str) -> dict[str, str] | None:
    """Spend ``raw_token`` for a new ``{"access", "refresh"}`` pair, or None if it is refused.

    The one rotation both transports use (ADR-0065). ``AuthenticationFailed``: the token is
    valid but ``USER_AUTHENTICATION_RULE`` refuses the user (inactive, or a suspended school).
    """
    serializer = TokenRefreshSerializer(data={"refresh": raw_token})
    try:
        serializer.is_valid(raise_exception=True)
    except InvalidToken, TokenError, AuthenticationFailed:
        return None
    return serializer.validated_data


def end_other_sessions(user: User, raw_token: str | None) -> dict[str, str] | None:
    """End every session of ``user``, and renew the one that presented ``raw_token``.

    The presented token is replaced, not spared, so a stolen copy of it dies too. A missing,
    refused or another user's token renews nothing.
    """
    renewed = None
    if raw_token and _owner_id(raw_token) == str(user.pk):
        renewed = rotate_refresh_token(raw_token)
    keep_jti = _parse(renewed["refresh"])["jti"] if renewed else None
    revoke_refresh_tokens(user.pk, keep_jti=keep_jti)
    return renewed


def _parse(raw_token: Any) -> RefreshToken:
    """Verify an encoded token. `Any`: simplejwt annotates the string it takes as a ``Token``."""
    return RefreshToken(raw_token)


def _owner_id(raw_token: str) -> str | None:
    try:
        return _parse(raw_token).get("sub")
    except TokenError:
        return None


def revoke_refresh_tokens(user_id: uuid.UUID, *, keep_jti: str | None = None) -> None:
    """Blacklist every unexpired refresh token issued to ``user_id``, except ``keep_jti``."""
    live = OutstandingToken.objects.filter(
        user_id=user_id,
        expires_at__gt=timezone.now(),
        blacklistedtoken__isnull=True,
    )
    if keep_jti is not None:
        live = live.exclude(jti=keep_jti)
    BlacklistedToken.objects.bulk_create(
        [BlacklistedToken(token=token) for token in live], ignore_conflicts=True
    )
