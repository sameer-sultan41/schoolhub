"""Authentication endpoints.

These sit outside the tenant middleware's requirements: a user must be able to
authenticate before a tenant context exists. The tenant is derived from the account
and carried in the token thereafter.

Cookie contract (matches apps/dashboard/src/lib/auth.ts and packages/api-client):
  - The access token never touches a cookie — it's returned in the JSON body only,
    for the SPA to hold in memory.
  - ``REFRESH_COOKIE_NAME`` carries the rotating refresh token. HttpOnly, scoped to
    ``REFRESH_COOKIE_PATH``. The dashboard never calls these endpoints directly —
    it proxies login/refresh/logout/change-password through its own ``/api/auth/*``
    (see its lib/auth-proxy.ts) — so from the browser's perspective this cookie is always
    same-origin with whatever dashboard host it's currently on, host-only, no
    SameSite/cross-site concern at all. That proxy exists because a direct
    cross-origin call would put a tenant subdomain (``<slug>.PLATFORM_DOMAIN``) and
    this API's own fixed host on different "sites" for SameSite purposes in local
    dev: "localhost" has no further public-suffix structure, so browsers treat it as
    its own effective TLD, the same rule that makes an explicit ``Domain=.localhost``
    on a cookie be rejected outright (RFC 6265's public-suffix check, same as
    ``Domain=.com``) — a ``SameSite=Lax`` cookie set on one such "site" is never sent
    back on a fetch to the other.
  - A client that is not a browser opts out of the cookie and gets JSON only (ADR-0065):
    ``return_refresh_token`` at sign-in, then its own ``refresh_token`` in the body of
    refresh, logout and change-password. The two never mix: a body holds a refresh token
    only when the request sent credentials with the opt-in, or a refresh token of its own.
    The cookie's token is never returned in a body.
  - The dashboard's own presence-only session marker (``sh_session``, read by its Next
    proxy for route protection) is deliberately **not** set here at all — it can't be,
    since it needs to exist even before any API call happens. The dashboard sets and
    clears it itself from JS already running on whichever host the browser is on —
    see ``apps/dashboard/src/lib/auth.ts``.
"""

from __future__ import annotations

import contextlib
from collections.abc import Mapping
from datetime import timedelta
from typing import cast

from django.conf import settings
from django.http import HttpResponse
from drf_spectacular.utils import OpenApiResponse, PolymorphicProxySerializer, extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from core.api.exceptions import refusal_response
from core.api.throttling import AuthEndpointThrottle, PasswordCheckThrottle
from core.audit.services import record_security_event
from core.rbac import mfa
from core.rbac.impersonation import RefuseImpersonation, end_impersonation, is_impersonated
from core.rbac.mfa_notices.services import MfaChange, notify_mfa_change
from core.rbac.models import User
from core.rbac.permissions import FIRST_FACTOR_AMR, OTP_AMR, IsStaffOrPlatformUser
from core.rbac.serializers import (
    IDENTITY_CHECK_FAILED,
    ChangePasswordSerializer,
    CurrentPasswordSerializer,
    LoginSerializer,
    MeSerializer,
    MfaChallengeResponseSerializer,
    MfaConfirmResponseSerializer,
    MfaConfirmSerializer,
    MfaDisableSerializer,
    MfaEnrollResponseSerializer,
    MfaVerifySerializer,
    RefreshResponseSerializer,
    RefreshTokenInputSerializer,
    SignedInResponseSerializer,
    TokenDeliverySerializer,
    UserSerializer,
    issue_token_pair,
)
from core.rbac.sessions import end_other_sessions, revoke_refresh_tokens, rotate_refresh_token

REFRESH_COOKIE_NAME = "sh_refresh"
# Matches the dashboard's own public proxy path (/api/auth/*, see its next.config.ts),
# NOT this API's internal /api/v1/auth/* route — a cookie's Path is matched against
# whatever URL the browser actually requests, and since the dashboard never calls this
# API directly (see the module docstring), the browser only ever requests /api/auth/*.
REFRESH_COOKIE_PATH = "/api/auth"


def _simple_jwt_lifetime_seconds(key: str) -> int:
    lifetime = cast(timedelta, settings.SIMPLE_JWT[key])
    return int(lifetime.total_seconds())


def _set_auth_cookies(response: HttpResponse, *, refresh_token: str) -> None:
    response.set_cookie(
        REFRESH_COOKIE_NAME,
        refresh_token,
        max_age=_simple_jwt_lifetime_seconds("REFRESH_TOKEN_LIFETIME"),
        path=REFRESH_COOKIE_PATH,
        httponly=True,
        # secure=False only in DEBUG: local dev serves plain HTTP, and a Secure cookie
        # is silently dropped by the browser over HTTP.
        secure=not settings.DEBUG,
        samesite="Lax",
    )


def _clear_auth_cookies(response: HttpResponse) -> None:
    response.delete_cookie(REFRESH_COOKIE_NAME, path=REFRESH_COOKIE_PATH)


def _refused_password(request, serializer: CurrentPasswordSerializer) -> Response | None:
    """Validates ``serializer``; a refused current password is a returned 400 and a security event.

    Returned, not raised, so the event is kept. Any other invalid field raises as usual.
    """
    try:
        serializer.is_valid(raise_exception=True)
    except ValidationError as exc:
        if "current_password" not in serializer.errors:
            raise
        return _wrong_password(request, exc)
    return None


def _wrong_password(request, exc: ValidationError) -> Response:
    record_security_event(request, "auth.password.check_failed", tenant=request.user.tenant)
    return refusal_response(request, exc)


def _error_response(request, code: str, message: str, http_status: int) -> Response:
    """The error envelope, returned rather than raised.

    Under ``ATOMIC_REQUESTS`` a raised exception rolls back the request's transaction, and with
    it the security event just recorded; a refused sign-in must keep its audit row.
    """
    return Response(
        {
            "error": {
                "code": code,
                "message": message,
                "details": [],
                "request_id": getattr(request, "request_id", None),
            }
        },
        status=http_status,
    )


def _token_response(
    *, access: str, refresh: str, in_body: bool, extra: Mapping[str, object] | None = None
) -> Response:
    """The access token in the body; the refresh token in the cookie, or ``in_body`` instead."""
    data: dict[str, object] = {
        "access_token": access,
        "expires_in": _simple_jwt_lifetime_seconds("ACCESS_TOKEN_LIFETIME"),
        **(extra or {}),
    }
    if in_body:
        # RFC 6749 §5.1: no cache may keep a response that holds a token.
        return Response(
            {"data": {**data, "refresh_token": refresh}}, headers={"Cache-Control": "no-store"}
        )
    response = Response({"data": data})
    _set_auth_cookies(response, refresh_token=refresh)
    return response


def _second_factor_response(
    user: User,
    *,
    in_body: bool,
    only_session: bool = False,
    extra: Mapping[str, object] | None = None,
) -> Response:
    """Tokens for a user who passed the password and a second factor.

    ``only_session`` ends every other session of theirs.
    """
    refresh = issue_token_pair(user, amr=[FIRST_FACTOR_AMR, OTP_AMR])
    if only_session:
        revoke_refresh_tokens(user.pk, keep_jti=refresh["jti"])
    return _token_response(
        access=str(refresh.access_token),
        refresh=str(refresh),
        in_body=in_body,
        extra={"user": UserSerializer(user).data, **(extra or {})},
    )


def _presented_refresh_token(request, validated: Mapping[str, str]) -> tuple[str | None, bool]:
    """The caller's refresh token, and whether it came in the body (ADR-0065).

    A body token wins outright: the cookie is then neither read, set nor cleared.
    """
    if "refresh_token" in validated:
        return validated["refresh_token"], True
    return request.COOKIES.get(REFRESH_COOKIE_NAME), False


def _refresh_token_input(request) -> tuple[str | None, bool]:
    serializer = RefreshTokenInputSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    return _presented_refresh_token(request, serializer.validated_data)


class LoginView(APIView):
    """Password sign-in: the first step of the login state machine (auth-and-rbac §1).

    A user with ``mfa_enabled`` gets a challenge (``mfa_required``, ``mfa_token``) and no token
    or cookie; ``MfaVerifyView`` completes the sign-in. Everyone else gets the token pair with
    ``amr=["pwd"]``: the refresh token in the cookie, or in the body with
    ``return_refresh_token`` (ADR-0065).
    """

    permission_classes = [AllowAny]
    throttle_classes = [AuthEndpointThrottle]
    serializer_class = LoginSerializer

    @extend_schema(
        request=LoginSerializer,
        responses={
            200: PolymorphicProxySerializer(
                component_name="LoginResponse",
                serializers=[SignedInResponseSerializer, MfaChallengeResponseSerializer],
                resource_type_field_name=None,
            )
        },
    )
    def post(self, request):
        # Checked apart from the credentials, whose every error is a 401 and a failed login.
        delivery = TokenDeliverySerializer(data=request.data)
        delivery.is_valid(raise_exception=True)

        serializer = LoginSerializer(data=request.data, context={"request": request})
        if not serializer.is_valid():
            record_security_event(
                request, "auth.login.failed", identifier=request.data.get("identifier")
            )
            return _error_response(
                request,
                "invalid_credentials",
                "Incorrect credentials.",
                status.HTTP_401_UNAUTHORIZED,
            )

        validated = serializer.validated_data
        if validated.get("mfa_required"):
            record_security_event(request, "auth.login.mfa_challenged")
            return Response({"data": {"mfa_required": True, "mfa_token": validated["mfa_token"]}})

        record_security_event(request, "auth.login.succeeded")
        return _token_response(
            access=validated["access"],
            refresh=validated["refresh"],
            in_body=delivery.validated_data.get("return_refresh_token", False),
            extra={"user": validated["user"]},
        )


class MfaVerifyView(APIView):
    """``POST /auth/mfa:verify``: the ``second_factor`` step, completing a challenged login.

    Trades login's ``mfa_token`` and either a TOTP ``code`` or a ``recovery_code`` for the token
    pair with ``amr=["pwd","otp"]``. A wrong code is a 400 ``invalid_mfa_code``. Every attempt
    counts against the challenge (``MFA_CHALLENGE_MAX_ATTEMPTS``; past it, or once used, a 400
    ``mfa_challenge_invalid`` and the client signs in again) and against the account
    (``MFA_MAX_FAILED_ATTEMPTS`` consecutive failures lock it: 429 ``mfa_locked``, for twice as
    long each time; ``MFA_PERMANENT_LOCKOUT_ATTEMPTS`` failures lock it until an operator runs
    ``create_platform_admin --unlock-mfa`` or ``reset_school_user_mfa --unlock``).
    """

    permission_classes = [AllowAny]
    throttle_classes = [AuthEndpointThrottle]

    @extend_schema(request=MfaVerifySerializer, responses={200: SignedInResponseSerializer})
    def post(self, request):
        serializer = MfaVerifySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        try:
            challenge = mfa.redeem_challenge(data["mfa_token"])
        except mfa.MfaChallengeInvalid as exc:
            record_security_event(request, "auth.mfa.failed", reason="challenge")
            return refusal_response(request, exc)

        user = challenge.user
        tenant = user.tenant
        method = "totp" if "code" in data else "recovery_code"
        try:
            if method == "totp":
                passed = mfa.verify(user, data["code"])
            else:
                passed = mfa.use_recovery_code(user, data["recovery_code"])
        except mfa.MfaLockedOut as exc:
            record_security_event(
                request, "auth.mfa.locked", tenant=tenant, user_id=str(user.pk), method=method
            )
            return refusal_response(request, exc)
        if not passed:
            record_security_event(
                request, "auth.mfa.failed", tenant=tenant, user_id=str(user.pk), method=method
            )
            return refusal_response(request, mfa.InvalidMfaCode())

        mfa.close_challenge(challenge)
        record_security_event(request, "auth.login.succeeded", user_id=str(user.pk), method=method)
        return _second_factor_response(user, in_body=data.get("return_refresh_token", False))


class MfaEnrollView(APIView):
    """``POST /auth/mfa:enroll``: a new TOTP secret, stored encrypted and not yet enabled.

    Asks for the current password (400 on ``current_password``): ``:confirm`` answers with a
    30-day session, which an access token alone must not be enough to get.

    For a school's staff and platform users; a guardian or student gets 404 (ADR-0085). Refused
    409 ``mfa_already_enabled`` once MFA is on, so a password-only token can never replace an
    enrolled factor (ruling A2); whoever lost theirs is reset by a colleague
    (``/staff/{id}:reset-mfa``) or, for an operator, with ``create_platform_admin --reset-mfa``.
    Refused 403 ``impersonation_forbidden`` under impersonation (ADR-0037).
    """

    permission_classes = [IsAuthenticated, RefuseImpersonation, IsStaffOrPlatformUser]
    throttle_classes = [AuthEndpointThrottle, PasswordCheckThrottle]

    @extend_schema(request=CurrentPasswordSerializer, responses={200: MfaEnrollResponseSerializer})
    def post(self, request):
        serializer = CurrentPasswordSerializer(data=request.data, context={"request": request})
        if refusal := _refused_password(request, serializer):
            return refusal
        try:
            secret, otpauth_uri = mfa.begin_enrolment(request.user)
        except mfa.PasswordChanged:
            return _wrong_password(
                request, ValidationError({"current_password": [IDENTITY_CHECK_FAILED]})
            )
        record_security_event(request, "auth.mfa.enrolment_started", tenant=request.user.tenant)
        return Response({"data": {"secret": secret, "otpauth_uri": otpauth_uri}})


class MfaConfirmView(APIView):
    """``POST /auth/mfa:confirm``: a first code turns MFA on.

    Returns ten single-use recovery codes, shown this once, and a fresh token pair whose
    ``amr`` carries ``"otp"``, so the console opens without signing in again. Its refresh token
    only ever goes in the cookie, so a page script can never read the 30-day token (ADR-0065).
    Every other session ends, so one opened with a stolen password does not outlive this.
    """

    permission_classes = [IsAuthenticated, RefuseImpersonation, IsStaffOrPlatformUser]
    throttle_classes = [AuthEndpointThrottle]

    @extend_schema(request=MfaConfirmSerializer, responses={200: MfaConfirmResponseSerializer})
    def post(self, request):
        serializer = MfaConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        tenant = request.user.tenant

        try:
            recovery_codes = mfa.confirm_enrolment(request.user, serializer.validated_data["code"])
        except mfa.MfaLockedOut as exc:
            record_security_event(request, "auth.mfa.locked", tenant=tenant, method="totp")
            return refusal_response(request, exc)
        if recovery_codes is None:
            record_security_event(request, "auth.mfa.failed", tenant=tenant, method="totp")
            return refusal_response(request, mfa.InvalidMfaCode())

        record_security_event(request, "auth.mfa.enabled", tenant=tenant)
        notify_mfa_change(request.user, MfaChange.ENABLED)
        return _second_factor_response(
            request.user,
            in_body=False,
            only_session=True,
            extra={"recovery_codes": recovery_codes},
        )


class MfaDisableView(APIView):
    """``POST /auth/mfa:disable``: a school user turns their own second factor off.

    Asks for the password and a code or recovery code, the password first: a stolen session must
    not be able to use up the attempts and lock the owner out at sign-in. Open to any school user
    whose factor is on, a login that is also a guardian's included, or it could never turn off
    what it turned on. A platform user is refused 403 whatever the body (SEC-06): the console
    requires a second factor, and ``create_platform_admin --reset-mfa`` resets it.
    """

    permission_classes = [IsAuthenticated, RefuseImpersonation]
    throttle_classes = [AuthEndpointThrottle, PasswordCheckThrottle]

    @extend_schema(
        request=MfaDisableSerializer,
        responses={
            204: None,
            400: OpenApiResponse(
                description="validation_error (a wrong password names current_password), or "
                "invalid_mfa_code"
            ),
            403: OpenApiResponse(
                description="A platform account, or the caller is impersonating "
                "(impersonation_forbidden)"
            ),
            409: OpenApiResponse(description="mfa_not_enabled"),
            429: OpenApiResponse(
                description="mfa_locked, with Retry-After unless only a reset or an unlock lifts "
                "it, or too many requests"
            ),
        },
    )
    def post(self, request):
        user = request.user
        if user.is_platform:
            record_security_event(request, "auth.mfa.disable_refused")
            return refusal_response(
                request,
                PermissionDenied(
                    "A platform account cannot turn off two-factor authentication. "
                    "An operator resets it with create_platform_admin --reset-mfa."
                ),
            )
        serializer = MfaDisableSerializer(data=request.data, context={"request": request})
        if refusal := _refused_password(request, serializer):
            return refusal

        factor = {
            name: value
            for name, value in serializer.validated_data.items()
            if name != "current_password"
        }
        method = "totp" if "code" in factor else "recovery_code"
        try:
            passed = mfa.disable(user, **factor)
        except mfa.MfaNotEnabled as exc:
            return refusal_response(request, exc)
        except mfa.MfaLockedOut as exc:
            record_security_event(request, "auth.mfa.locked", tenant=user.tenant, method=method)
            return refusal_response(request, exc)
        if not passed:
            record_security_event(request, "auth.mfa.failed", tenant=user.tenant, method=method)
            return refusal_response(request, mfa.InvalidMfaCode())

        record_security_event(request, "auth.mfa.disabled", tenant=user.tenant, method=method)
        notify_mfa_change(user, MfaChange.DISABLED)
        return Response(status=status.HTTP_204_NO_CONTENT)


class RefreshView(APIView):
    """Rotating refresh. A token that was already rotated is refused (401).

    A browser sends no body: its token is read from the cookie and the new one goes back there.
    Any other client sends ``refresh_token`` and gets the new one in the body; the cookie is
    then ignored (ADR-0065).
    """

    permission_classes = [AllowAny]
    throttle_classes = [AuthEndpointThrottle]

    @extend_schema(request=RefreshTokenInputSerializer, responses={200: RefreshResponseSerializer})
    def post(self, request):
        raw_token, in_body = _refresh_token_input(request)
        if not raw_token:
            return Response(status=status.HTTP_401_UNAUTHORIZED)

        renewed = rotate_refresh_token(raw_token)
        if renewed is None:
            if in_body:
                return _error_response(
                    request,
                    "unauthenticated",
                    "This session has ended. Sign in again.",
                    status.HTTP_401_UNAUTHORIZED,
                )
            # Clear the cookie so the browser stops trying.
            response = Response(status=status.HTTP_401_UNAUTHORIZED)
            _clear_auth_cookies(response)
            return response

        return _token_response(
            access=renewed["access"], refresh=renewed["refresh"], in_body=in_body
        )


class LogoutView(APIView):
    """Ends the session: blacklists the refresh token (the cookie's, or the body's), or, under
    impersonation, releases the grant and leaves the cookie alone (the operator's tab holds
    none of its own).
    """

    permission_classes = [IsAuthenticated]

    @extend_schema(request=RefreshTokenInputSerializer, responses={204: None})
    def post(self, request):
        if is_impersonated(request):
            end_impersonation(request)
            return Response(status=status.HTTP_204_NO_CONTENT)

        raw_token, in_body = _refresh_token_input(request)
        if raw_token:
            # An already-invalid token means the session is gone, which is the
            # outcome the caller wanted; surfacing an error helps nobody.
            with contextlib.suppress(TokenError):
                RefreshToken(raw_token).blacklist()
        record_security_event(request, "auth.logout")
        response = Response(status=status.HTTP_204_NO_CONTENT)
        if not in_body:
            _clear_auth_cookies(response)
        return response


class MeView(APIView):
    """The authenticated principal, with effective permissions for UI gating, and the
    impersonation the session runs under (`impersonation`, null for a normal session)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses={200: MeSerializer})
    def get(self, request):
        return Response({"data": MeSerializer(request.user, context={"request": request}).data})


class ChangePasswordView(APIView):
    """Sets the caller's new password and ends their other sessions (ADR-0065).

    The refresh token the caller presents is replaced: a browser gets the new one in its cookie
    (204), a client that sent ``refresh_token`` gets it in the body (200). Without a live token
    of their own every session ends, and the answer is a plain 204: sign in again once the
    access token expires. Refused 403 ``impersonation_forbidden`` under impersonation
    (ADR-0037).
    """

    permission_classes = [IsAuthenticated, RefuseImpersonation]
    throttle_classes = [AuthEndpointThrottle, PasswordCheckThrottle]

    @extend_schema(
        request=ChangePasswordSerializer, responses={200: RefreshResponseSerializer, 204: None}
    )
    def post(self, request):
        serializer = ChangePasswordSerializer(data=request.data, context={"request": request})
        if refusal := _refused_password(request, serializer):
            return refusal
        serializer.save()
        raw_token, in_body = _presented_refresh_token(request, serializer.validated_data)
        renewed = end_other_sessions(request.user, raw_token)
        record_security_event(request, "auth.password.changed")

        if renewed is not None and in_body:
            return _token_response(
                access=renewed["access"], refresh=renewed["refresh"], in_body=True
            )
        response = Response(status=status.HTTP_204_NO_CONTENT)
        if renewed is not None:
            _set_auth_cookies(response, refresh_token=renewed["refresh"])
        return response
