"""Which guardians can be invited to the portal, and what stops the others.

Advice for the person reviewing: `invite_to_portal` decides again when it runs.
"""

from __future__ import annotations

import hashlib
import uuid
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from django.contrib.auth.hashers import UNUSABLE_PASSWORD_PREFIX
from django.db import connection
from django.db.models import (
    Case,
    CharField,
    Count,
    Exists,
    F,
    OuterRef,
    Q,
    QuerySet,
    Subquery,
    TextChoices,
    Value,
    When,
)
from django.db.models.functions import Coalesce, Lower, Trim

from apps.student_management.models import Guardian
from apps.student_management.portal_accounts.services import (
    PortalStatus,
    eligible_guardians,
    holds_other_identity,
    portal_links,
    with_portal_status,
)
from core.rbac.models import Invitation, InvitationKind, User


class InviteState(TextChoices):
    READY = "ready", "Ready to invite"
    RESEND = "resend", "Expired or not delivered"
    PROBLEM = "problem", "Needs correcting first"
    INVITED = "invited", "Invited"
    ACTIVE = "active", "Active"
    INACTIVE = "inactive", "Inactive"


class InviteProblem(TextChoices):
    NO_EMAIL = "no_email", "No email address"
    NOT_ELIGIBLE = "not_eligible", "No enrolled child with portal access"
    EMAIL_IN_USE = "email_in_use", "The address belongs to another account"
    EMAIL_SHARED = "email_shared", "Another guardian has the same address"


MAX_GUARDIANS_PER_SEND = 5_000

SENDABLE = (InviteState.READY, InviteState.RESEND)

_NO_PROBLEM = ""


def comparable_address(guardian: Guardian) -> str:
    return (guardian.email or "").strip().lower()


def _comparable_email() -> Lower:
    return Lower(Trim(Coalesce(F("email"), Value(""))))


def _was_used() -> Q:
    """Somebody has signed in to the linked account: `never_activated`, reversed.

    Such an account keeps its own address, which this list does not show.
    """
    account = User.objects.filter(pk=OuterRef("user_id"))
    has_password = account.exclude(password__startswith=UNUSABLE_PASSWORD_PREFIX)
    accepted = Invitation.objects.filter(user_id=OuterRef("user_id"), accepted_at__isnull=False)
    return Q(Exists(has_password)) | Q(Exists(accepted))


def disable_jit() -> None:
    """Stop PostgreSQL compiling the queries of this transaction.

    It overestimates the review query: for 5,000 guardians it spent 3.5 seconds compiling a count
    that runs in 0.05.
    """
    with connection.cursor() as cursor:
        cursor.execute("SET LOCAL jit = off")


def with_invite_state(
    queryset: QuerySet[Guardian], *, tenant_id: uuid.UUID, address: str | None = None
) -> QuerySet[Any]:
    """Annotate `portal_status`, `invite_problem` ("" for none) and `invite_state`.

    `address` is the one address `queryset` holds, from `comparable_address`: the school's
    other accounts and guardians are then not all compared for a single row.
    """
    same_address = Q() if address is None else Q(comparable=address)
    # `users` has no row-level security, so the tenant is named here.
    taken = (
        User.objects.filter(tenant_id=tenant_id, deleted_at__isnull=True)
        .annotate(comparable=_comparable_email())
        .filter(same_address)
        .values("comparable")
    )
    signed_in = User.objects.filter(pk=OuterRef("user_id"), is_active=True)
    shared = (
        eligible_guardians()
        .filter(~Exists(signed_in))
        .annotate(comparable=_comparable_email())
        .filter(same_address)
        .order_by()
        .values("comparable")
        .annotate(guardians=Count("pk"))
        .filter(guardians__gt=1)
        .values("comparable")
    )
    own_account = User.objects.filter(pk=OuterRef("user_id"), deleted_at__isnull=True).annotate(
        comparable=_comparable_email()
    )
    settled = Q(
        portal_status__in=[PortalStatus.ACTIVE, PortalStatus.INVITED, PortalStatus.INACTIVE]
    )

    return (
        with_portal_status(queryset)
        .alias(
            invite_address=_comparable_email(),
            own_address=Subquery(own_account.values("comparable")[:1]),
        )
        .annotate(
            invite_problem=Case(
                When(settled | _was_used(), then=Value(_NO_PROBLEM)),
                When(invite_address="", then=Value(InviteProblem.NO_EMAIL)),
                When(
                    ~Exists(eligible_guardians().filter(pk=OuterRef("pk"))),
                    then=Value(InviteProblem.NOT_ELIGIBLE),
                ),
                When(
                    holds_other_identity("user_id", kind=InvitationKind.GUARDIAN),
                    then=Value(InviteProblem.EMAIL_IN_USE),
                ),
                # Their own pending account already has the address: a plain resend.
                When(invite_address=F("own_address"), then=Value(_NO_PROBLEM)),
                When(invite_address__in=taken, then=Value(InviteProblem.EMAIL_IN_USE)),
                When(invite_address__in=shared, then=Value(InviteProblem.EMAIL_SHARED)),
                default=Value(_NO_PROBLEM),
                output_field=CharField(),
            )
        )
        .annotate(
            invite_state=Case(
                When(~Q(invite_problem=_NO_PROBLEM), then=Value(InviteState.PROBLEM)),
                When(portal_status=PortalStatus.NONE, then=Value(InviteState.READY)),
                When(portal_status=PortalStatus.ACTIVE, then=Value(InviteState.ACTIVE)),
                When(portal_status=PortalStatus.INVITED, then=Value(InviteState.INVITED)),
                When(
                    Q(portal_status=PortalStatus.INACTIVE) | _was_used(),
                    then=Value(InviteState.INACTIVE),
                ),
                default=Value(InviteState.RESEND),
                output_field=CharField(),
            )
        )
    )


def opened_child_ids(guardian_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, list[uuid.UUID]]:
    """Every child each guardian's account opens, in the whole school."""
    children: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    links = portal_links().filter(guardian_id__in=guardian_ids)
    for guardian_id, student_id in links.values_list("guardian_id", "student_id"):
        children[guardian_id].append(student_id)
    return children


def review_version(guardian: Guardian, *, child_ids: Iterable[uuid.UUID]) -> str:
    """What an approval covers: where the email goes and which children it opens.

    `updated_at` would miss a child linked later, which does not touch the guardian.
    """
    parts = [comparable_address(guardian), *sorted(str(child_id) for child_id in child_ids)]
    return hashlib.sha256("\n".join(parts).encode()).hexdigest()
