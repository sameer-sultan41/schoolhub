"""Audit recording.

Kept as a function rather than a signal so the audit entry carries request context
(actor, ip, request id) that signals cannot see, and so it is obvious at the call
site that a mutation is audited.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence
from typing import Any

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.db.models import QuerySet

from core.api.client_ip import client_ip
from core.audit.models import AuditLog
from core.rbac.impersonation import get_current_impersonation

logger = logging.getLogger(__name__)

# Never persist these into the audit trail, even if a serializer exposes them.
_REDACTED_FIELDS = frozenset(
    {
        "password",
        "new_password",
        "old_password",
        "token",
        "refresh",
        "access",
        "secret",
        "api_key",
        "otp",
        "national_id",
        "license_no",
        "bank_account",
        "iban",
        "cvv",
        "medical_notes",
        "photo_url",
        "cover_url",
    }
)

_REDACTED = "[redacted]"


def _redact(payload: Any) -> Any:
    if isinstance(payload, dict):
        return {
            key: (_REDACTED if key.lower() in _REDACTED_FIELDS else _redact(value))
            for key, value in payload.items()
        }
    if isinstance(payload, list):
        return [_redact(item) for item in payload]
    return payload


def _json_safe(payload: Any) -> Any:
    """Coerce a serializer payload into the types ``json.dumps`` accepts.

    DRF returns native objects — ``uuid.UUID`` from a ``PrimaryKeyRelatedField``,
    ``Decimal`` from a money field, ``date`` where a serializer declares one — and
    only stringifies them when it *renders* a response. A ``JSONField`` gets no
    such step: psycopg dumps the value with the plain stdlib encoder, so a single
    UUID raises ``TypeError`` from inside ``Model.save_base``, which marks the
    surrounding ATOMIC_REQUESTS transaction for rollback. Django then discards
    that transaction without raising, so the client keeps its 201 for a row that
    no longer exists. This conversion is load-bearing, not cosmetic.
    """
    return json.loads(json.dumps(payload, cls=DjangoJSONEncoder))


def _request_entry(
    request, action: str, instance, *, before: dict | None = None, after: dict | None = None
) -> AuditLog:
    """The unsaved row for one mutation made in ``request``."""
    user = getattr(request, "user", None)
    return AuditLog(
        tenant=getattr(request, "tenant", None),
        actor=user if user and user.is_authenticated else None,
        impersonated_by=getattr(request, "impersonated_by", None),
        action=action,
        resource_type=instance._meta.label_lower,
        resource_id=getattr(instance, "pk", None),
        before=_json_safe(_redact(before)) if before is not None else None,
        after=_json_safe(_redact(after)) if after is not None else None,
        request_id=getattr(request, "request_id", "") or "",
        ip_address=client_ip(request),
        user_agent=request.META.get("HTTP_USER_AGENT", "")[:400],
    )


def record_audit(
    request,
    action: str,
    instance,
    *,
    before: dict | None = None,
    after: dict | None = None,
) -> AuditLog | None:
    """Write one audit row. Never raises — a logging failure must not fail the request."""
    try:
        entry = _request_entry(request, action, instance, before=before, after=after)
        # The savepoint is what makes the promise above true. Swallowing the
        # exception is not enough: a failed write marks the caller's transaction
        # for rollback, and under ATOMIC_REQUESTS Django then throws the whole
        # request away at exit *silently* — the mutation vanishes while the view
        # still answers 2xx. Rolling back to a savepoint confines the loss to
        # this row, which is the trade the docstring intends.
        with transaction.atomic():
            entry.save(force_insert=True)
        return entry
    except Exception:
        logger.exception("failed to write audit log", extra={"action": action})
        return None


def record_audits(request, action: str, changes: Sequence[tuple[Any, dict]]) -> list[AuditLog]:
    """``record_audit`` for many instances of one action, each with its ``after``, in one insert.

    Never raises. The rows are written together, so a failure loses all of them.
    """
    try:
        entries = [
            _request_entry(request, action, instance, after=after) for instance, after in changes
        ]
        # Savepointed for the same reason as record_audit.
        with transaction.atomic():
            return AuditLog.objects.bulk_create(entries)
    except Exception:
        logger.exception("failed to write audit logs", extra={"action": action})
        return []


def audit_trail(*, tenant_id, instance, action: str) -> QuerySet[AuditLog]:
    """The audit rows of one ``action`` on one record of one school, newest first.

    `audit_logs` has no RLS, so the school is filtered here, never left to the caller.
    """
    return AuditLog.objects.filter(
        tenant_id=tenant_id,
        resource_type=instance._meta.label_lower,
        resource_id=instance.pk,
        action=action,
    ).order_by("-created_at", "-id")


def record_system_audit(
    tenant_id,
    action: str,
    instance,
    *,
    context: dict | None = None,
    actor_id=None,
    impersonated_by=None,
) -> AuditLog | None:
    """``record_audit`` with no request: a gateway callback, a sweep, a service hook.

    No IP or request id. ``actor_id`` is the user a service ran for, None for work no user
    performed; the operator impersonating that user is recorded too (ADR-0037). A worker has no
    impersonation bound, so a job passes ``impersonated_by``, stored when it was requested.
    ``context`` says what happened and is stored as ``after``. Never raises, for
    ``record_audit``'s reason.
    """
    try:
        if impersonated_by is None and actor_id is not None:
            impersonation = get_current_impersonation()
            impersonated_by = impersonation.operator_id if impersonation else None
        with transaction.atomic():
            return AuditLog.objects.create(
                tenant_id=tenant_id,
                actor_id=actor_id,
                impersonated_by=impersonated_by,
                action=action,
                resource_type=instance._meta.label_lower,
                resource_id=getattr(instance, "pk", None),
                after=_json_safe(_redact(context)) if context is not None else None,
            )
    except Exception:
        logger.exception("failed to write system audit log", extra={"action": action})
        return None


def record_security_event(request, action: str, *, tenant=None, **context) -> None:
    """Auth-related events (login, MFA change, role change, export, impersonation).

    ``tenant`` names the school for an unauthenticated endpoint that has none bound: one
    that resolved it from the body (ADR-0033), or a payment callback whose URL names it.
    Otherwise the middleware's ``request.tenant`` is used.
    """
    try:
        user = getattr(request, "user", None)
        # Savepointed for the same reason as record_audit: a failed security-event
        # write must not silently undo the password change that prompted it.
        with transaction.atomic():
            AuditLog.objects.create(
                tenant=tenant if tenant is not None else getattr(request, "tenant", None),
                actor=user if user and getattr(user, "is_authenticated", False) else None,
                impersonated_by=getattr(request, "impersonated_by", None),
                action=action,
                resource_type="security.event",
                after=_json_safe(_redact(context)) or None,
                request_id=getattr(request, "request_id", "") or "",
                ip_address=client_ip(request),
                user_agent=request.META.get("HTTP_USER_AGENT", "")[:400],
            )
    except Exception:
        logger.exception("failed to write security event", extra={"action": action})


def record_task_security_event(
    action: str, *, tenant_id, actor_id=None, resource_id=None, **context
) -> None:
    """A security event raised by background work, which has no request to read.

    Same row shape and the same never-raise promise as :func:`record_security_event`;
    the tenant and actor are passed in because a Celery task has no ``request``.
    """
    try:
        with transaction.atomic():
            AuditLog.objects.create(
                tenant_id=tenant_id,
                actor_id=actor_id,
                action=action,
                resource_type="security.event",
                resource_id=resource_id,
                after=_json_safe(_redact(context)) or None,
            )
    except Exception:
        logger.exception("failed to write security event", extra={"action": action})
