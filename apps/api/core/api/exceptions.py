"""Uniform error envelope.

Contract (docs/02-architecture/api-architecture.md §2.3)::

    {"error": {"code", "message", "details": [{"field", "issue"}], "request_id"}}

Status codes: 400 validation, 401 unauthenticated, 403 permission, 404 not-found
*and cross-tenant* (never reveal existence), 409 conflict, 422 domain-rule,
429 rate-limited.
"""

from __future__ import annotations

import logging

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.db import IntegrityError
from django.http import Http404
from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

logger = logging.getLogger(__name__)

_CODE_BY_STATUS = {
    status.HTTP_400_BAD_REQUEST: "validation_error",
    status.HTTP_401_UNAUTHORIZED: "unauthenticated",
    status.HTTP_403_FORBIDDEN: "permission_denied",
    status.HTTP_404_NOT_FOUND: "not_found",
    status.HTTP_405_METHOD_NOT_ALLOWED: "method_not_allowed",
    status.HTTP_409_CONFLICT: "conflict",
    status.HTTP_422_UNPROCESSABLE_ENTITY: "unprocessable",
    status.HTTP_429_TOO_MANY_REQUESTS: "rate_limited",
}


class CodedAPIException(exceptions.APIException):
    """Marker base for an exception whose ``default_code`` is part of the contract.

    The handler resolves a DRF built-in's code from its status, but keeps the
    code of anything subclassing this, so a feature module can add a code of its
    own (``ai_quota_exceeded``) without editing the handler. ``meta`` passes
    through untouched, as on ``DomainRuleViolation``. A new code also goes in
    ``packages/types/src/api.ts``; ``tests/test_api_contract.py`` checks the two.
    """

    def __init__(self, detail=None, code=None, *, meta: dict | None = None) -> None:
        super().__init__(detail, code)
        self.meta = meta


class DomainRuleViolation(exceptions.APIException):
    """A request that is well-formed but violates a business rule.

    `meta` carries machine-readable context that must survive intact.
    `_flatten_details` deliberately shreds nested structures into flat
    `{field, issue}` strings, which is right for field errors and wrong for a
    payload a client has to act on: a timetable publish refusal returns the full
    conflict list so the grid can highlight every clashing cell, and flattening
    turned that into `conflicts[0].slot_ids` repeated once per id — of which
    `ApiError.fieldErrors()` keeps only the first. The client would highlight one
    side of a double booking and not the other.

    Anything in `meta` is passed through as JSON, untouched. Use it only for
    structured context; a human-readable reason still belongs in `detail`.
    """

    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    default_detail = "This action violates a business rule."
    default_code = "domain_rule_violation"

    def __init__(self, detail=None, code=None, *, meta: dict | None = None) -> None:
        super().__init__(detail, code)
        self.meta = meta


class Conflict(exceptions.APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "The resource is in a conflicting state."
    default_code = "conflict"


class InvalidLink(exceptions.APIException):
    """An emailed account link (invitation or password reset) that cannot be used.

    One code and one message for every reason (unknown school, unknown, used, revoked or
    expired token, a person no longer eligible), so an unauthenticated caller learns
    nothing about which accounts or invitations exist.
    """

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "This link is invalid or has expired."
    default_code = "invalid_link"


class ModuleDisabled(exceptions.APIException):
    """The requested module is not enabled for this tenant.

    Raised by ``core.api.permissions.RequiresModuleFeature``. Distinct from the
    generic 403 ``permission_denied`` so a client can tell
    "your plan doesn't include this" from "ask an admin for access" apart.
    """

    status_code = status.HTTP_403_FORBIDDEN
    default_detail = "This module is not enabled for your school."
    default_code = "module_disabled"


class TenantNotFound(exceptions.APIException):
    """The caller's tenant is deleted. The code `TenantMiddleware` sends for the same case."""

    status_code = status.HTTP_404_NOT_FOUND
    default_detail = "Tenant is not available."
    default_code = "tenant_not_found"


class TenantSuspended(exceptions.APIException):
    """The caller's tenant is suspended or deprovisioned (not `Tenant.is_operational`).

    The code `TenantMiddleware` sends for the same case; raised by
    `TenantScopedViewSetMixin`, which resolves the tenant after JWT authentication,
    where the middleware cannot.
    """

    status_code = status.HTTP_403_FORBIDDEN
    default_detail = "Tenant is not available."
    default_code = "tenant_suspended"


def refusal_response(request, exc: exceptions.APIException) -> Response:
    """``exc`` as the error envelope, returned rather than raised.

    Under ``ATOMIC_REQUESTS`` a raised exception rolls back the request's transaction, and with
    it the security event just recorded; a refused sign-in or handoff must keep its audit row.
    A timed lock's ``wait`` becomes ``Retry-After``, as DRF's handler does for a throttle, and a
    ``ValidationError`` names its fields.
    """
    code, message, details = str(exc.default_code), str(exc.detail), []
    if isinstance(exc, exceptions.ValidationError):
        code = _CODE_BY_STATUS[exc.status_code]
        details = _flatten_details(exc.detail)
        message = details[0]["issue"] if len(details) == 1 else code
    response = Response(
        {
            "error": {
                "code": code,
                "message": message,
                "details": details,
                "request_id": getattr(request, "request_id", None),
            }
        },
        status=exc.status_code,
    )
    wait = getattr(exc, "wait", None)
    if wait:
        response["Retry-After"] = str(wait)
    return response


def _flatten_details(detail, prefix: str = "") -> list[dict[str, str]]:
    """Turn DRF's nested error structure into a flat, client-friendly list."""
    details: list[dict[str, str]] = []

    if isinstance(detail, dict):
        for field, value in detail.items():
            path = f"{prefix}.{field}" if prefix else str(field)
            details.extend(_flatten_details(value, path))
    elif isinstance(detail, list):
        for index, value in enumerate(detail):
            # Index only matters for lists of objects, not lists of messages.
            path = prefix if isinstance(value, str) else f"{prefix}[{index}]"
            details.extend(_flatten_details(value, path))
    else:
        details.append({"field": prefix or "non_field", "issue": str(detail)})

    return details


def envelope_exception_handler(exc, context):
    request = context.get("request")
    request_id = getattr(request, "request_id", None)

    # Translate framework/database exceptions DRF does not handle natively.
    if isinstance(exc, Http404):
        exc = exceptions.NotFound()
    elif isinstance(exc, DjangoPermissionDenied):
        exc = exceptions.PermissionDenied()
    elif isinstance(exc, IntegrityError):
        logger.warning("integrity error", exc_info=exc, extra={"request_id": request_id})
        exc = Conflict("The request conflicts with existing data.")

    response = drf_exception_handler(exc, context)
    if response is None:
        # Unhandled: let Django's 500 path handle it so the error is reported,
        # rather than silently returning a tidy envelope for a real bug.
        return None

    # Our own domain exceptions carry a meaningful code; DRF's built-ins carry
    # generic ones ("invalid", "not_authenticated") that leak framework vocabulary
    # into the documented contract, so those resolve from the status instead.
    if isinstance(
        exc,
        CodedAPIException
        | DomainRuleViolation
        | Conflict
        | InvalidLink
        | ModuleDisabled
        | TenantNotFound
        | TenantSuspended,
    ):
        code = exc.default_code
    else:
        code = _CODE_BY_STATUS.get(
            response.status_code, getattr(exc, "default_code", None) or "error"
        )
    detail = getattr(exc, "detail", response.data)
    details = _flatten_details(detail)
    message = (
        details[0]["issue"]
        if len(details) == 1
        else _CODE_BY_STATUS.get(response.status_code, "Request failed.")
    )

    if response.status_code >= 500:
        logger.error("server error", exc_info=exc, extra={"request_id": request_id})

    error: dict = {
        "code": code,
        "message": message,
        "details": details,
        "request_id": request_id,
    }
    # Only present when the raiser had structured context to hand back — see
    # DomainRuleViolation. Absent everywhere else, so the common envelope is
    # unchanged.
    meta = getattr(exc, "meta", None)
    if meta:
        error["meta"] = meta

    return Response(
        {"error": error},
        status=response.status_code,
        headers=getattr(response, "headers", None),
    )
