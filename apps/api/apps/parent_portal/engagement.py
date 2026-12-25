"""How far guardians use the portal, class by class (module doc §13)."""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from typing import TYPE_CHECKING, Any

from django.utils import timezone

from apps.communication.notices.services.readership import NoticeCounts, notice_counts_by_user
from apps.school_organization.models import Class
from apps.student_management.services import STUDENT_SCOPE, active_students, portal_guardian_links
from core.rbac.permissions import scope_queryset

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.tenancy.models import Tenant

#: Their account, if they have one, and when it last signed in.
type _Guardian = tuple[uuid.UUID | None, datetime.datetime | None]

RECENT_SIGN_IN = datetime.timedelta(days=30)
_NO_NOTICES = NoticeCounts(sent=0, read=0)


def _percentage(part: int, *, of: int) -> Decimal | None:
    if not of:
        return None
    return (Decimal(100 * part) / of).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)


def parent_engagement(
    *,
    user: User,
    permission: str,
    tenant: Tenant,
    start_date: datetime.date,
    end_date: datetime.date,
    campus_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    """One row per class with students ``user`` reaches under ``permission``, lowest class first.

    A guardian counts once in each class they have a child in. The dates apply to the notices;
    the sign-ins are as of now, because only the last one is stored. A fixed number of queries.
    """
    students = scope_queryset(active_students(), user, permission=permission, **STUDENT_SCOPE)
    if campus_id is not None:
        students = students.filter(campus_id=campus_id)
    if class_id is not None:
        students = students.filter(active_class_id=class_id)
    classes = (
        Class.objects.alive()
        .filter(pk__in=students.order_by().values("active_class_id"))
        .order_by("level", "name", "pk")
        .values_list("pk", "name")[:limit]
    )
    links = portal_guardian_links(students).order_by()
    notices = notice_counts_by_user(
        links.filter(guardian__user_id__isnull=False).values("guardian__user_id"),
        start_date=start_date,
        end_date=end_date,
        tz=tenant.zone,
    )
    # Distinct, so two children in one class are one row.
    guardians: dict[uuid.UUID, list[_Guardian]] = defaultdict(list)
    for of_class, _, account, last_login in links.values_list(
        "active_class_id", "guardian_id", "guardian__user_id", "last_login"
    ).distinct():
        guardians[of_class].append((account, last_login))

    recent = timezone.now() - RECENT_SIGN_IN
    rows = []
    for pk, name in classes:
        sign_ins = [last_login for _, last_login in guardians[pk] if last_login is not None]
        counts = [notices.get(account, _NO_NOTICES) for account, _ in guardians[pk] if account]
        sent = sum(count.sent for count in counts)
        read = sum(count.read for count in counts)
        rows.append(
            {
                "class_name": name,
                "guardians_with_access": len(guardians[pk]),
                "signed_in_since_recorded": len(sign_ins),
                "signed_in_last_30_days": sum(last_login >= recent for last_login in sign_ins),
                "notices_sent": sent,
                "notices_read": read,
                "read_rate": _percentage(read, of=sent),
            }
        )
    return rows
