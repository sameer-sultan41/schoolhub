"""Who a schedule sends to: people by name, and whoever holds a role when it runs."""

from __future__ import annotations

import uuid
from collections.abc import Collection, Iterable, Mapping
from typing import Any

from django.conf import settings
from django.db.models import Q

from apps.reporting_analytics.models import ReportSchedule
from apps.reporting_analytics.people import live_assignments, staff_accounts, staff_roles
from apps.reporting_analytics.permissions import SCHEDULE_DELETE, SCHEDULE_UPDATE, SCHEDULE_VIEW
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys
from core.reports.access import required_keys
from core.reports.options import Option
from core.reports.registry import registry

#: The most people, and the most roles, one options answer holds; a search narrows the rest.
OPTION_LIMIT = 50

#: With one of these an owner can stop their own schedule.
OWNER_ACTION_KEYS = frozenset({SCHEDULE_UPDATE, SCHEDULE_DELETE})


def _people(
    *,
    tenant_id: uuid.UUID,
    user_ids: Collection[uuid.UUID | str],
    role_ids: Collection[uuid.UUID | str],
) -> list[User]:
    roles = staff_roles(tenant_id).filter(pk__in=role_ids)
    holders = live_assignments().filter(role__in=roles).values("user_id")
    named = Q(pk__in=user_ids) | Q(pk__in=holders)
    return list(staff_accounts(tenant_id).filter(named).order_by("pk"))


def schedule_owner(schedule: ReportSchedule) -> User | None:
    """Whoever made the schedule, active or not. None when it names nobody, or nobody any more."""
    if schedule.created_by is None:
        return None
    return User.objects.filter(pk=schedule.created_by).first()


def owners_who_can_view(
    schedules: Iterable[ReportSchedule], *, tenant_id: uuid.UUID
) -> dict[uuid.UUID, frozenset[str]]:
    """The owners who are active staff and can open the schedules page, each with their keys."""
    ids = {row.created_by for row in schedules if row.created_by}
    held = {
        owner.pk: effective_permission_keys(owner)
        for owner in staff_accounts(tenant_id).filter(pk__in=ids)
    }
    return {pk: keys for pk, keys in held.items() if SCHEDULE_VIEW in keys}


def usable_by_owner(schedules: Iterable[ReportSchedule], *, tenant_id: uuid.UUID) -> set[uuid.UUID]:
    """The ids of the schedules whose owner can open, act on and still export them.

    The people rules of `assert_can_run`, for a whole page. A module that is off or a report
    that is gone is not the owner's doing, so neither counts against them.
    """
    schedules = list(schedules)
    owners = owners_who_can_view(schedules, tenant_id=tenant_id)
    usable = set()
    for schedule in schedules:
        held = owners.get(schedule.created_by) if schedule.created_by else None
        if held is None:
            continue
        try:
            needed = required_keys(registry.get(schedule.saved_report.report_key), "export")
        except LookupError:
            needed = frozenset()
        if held & OWNER_ACTION_KEYS and needed <= held:
            usable.add(schedule.pk)
    return usable


def resolve_recipients(schedule: ReportSchedule) -> list[User]:
    """The active staff of the schedule's school it sends to now, each once.

    It does not apply the limit of people: a role can have grown past it since.
    """
    return _people(
        tenant_id=schedule.tenant_id,
        user_ids=schedule.recipients["user_ids"],
        role_ids=schedule.recipients["role_ids"],
    )


def checked_recipients(
    *,
    tenant_id: uuid.UUID,
    user_ids: Collection[uuid.UUID],
    role_ids: Collection[uuid.UUID],
    stored: Mapping[str, Collection[str]] | None = None,
) -> dict[str, Any]:
    """The ``recipients`` value to store. One message for every id that cannot be used.

    An id that is already ``stored`` is kept even if it cannot be used now: a form sends the whole
    list, so someone who left would block every later change. `resolve_recipients` leaves it out.
    """
    users, roles = set(user_ids), set(role_ids)
    stored = stored or {"user_ids": (), "role_ids": ()}
    new_users = users - set(map(uuid.UUID, stored["user_ids"]))
    new_roles = roles - set(map(uuid.UUID, stored["role_ids"]))
    if not users and not roles:
        raise DomainRuleViolation({"recipients": "Choose at least one person or role."})
    if staff_accounts(tenant_id).filter(pk__in=new_users).count() != len(new_users):
        raise DomainRuleViolation(
            {"recipients.user_ids": "One or more people are not active staff of your school."}
        )
    if staff_roles(tenant_id).filter(pk__in=new_roles).count() != len(new_roles):
        raise DomainRuleViolation(
            {"recipients.role_ids": "One or more roles are not staff roles of your school."}
        )
    limit = settings.REPORT_SCHEDULE_RECIPIENTS
    if len(_people(tenant_id=tenant_id, user_ids=users, role_ids=roles)) > limit:
        raise DomainRuleViolation({"recipients": f"A schedule sends to at most {limit} people."})
    return {"user_ids": sorted(map(str, users)), "role_ids": sorted(map(str, roles))}


def recipient_options(*, tenant_id: uuid.UUID, search: str) -> dict[str, list[Option]]:
    """The people and roles matching every word of ``search``.

    A person without a name is left out: the only other label is their email address, which the
    caller may not be allowed to see.
    """
    people = staff_accounts(tenant_id).exclude(first_name="", last_name="")
    roles = staff_roles(tenant_id)
    for word in search.split():
        people = people.filter(Q(first_name__icontains=word) | Q(last_name__icontains=word))
        roles = roles.filter(name__icontains=word)
    return {
        "users": [
            Option(id=str(user.pk), label=f"{user.first_name} {user.last_name}".strip())
            for user in people.order_by("first_name", "last_name", "pk")[:OPTION_LIMIT]
        ],
        "roles": [
            Option(id=str(role.pk), label=role.name)
            for role in roles.order_by("name", "pk")[:OPTION_LIMIT]
        ],
    }
