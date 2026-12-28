"""Bill now, in bulk: one month, every rider the billing reconciliation marks (transport.md §13)."""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import TypedDict

from django.db.models import QuerySet

from apps.fees_finance.bill_now import bill_charges_now
from apps.student_management.models import Student
from apps.student_management.services import STUDENT_SCOPE
from apps.transport.charges import MonthBalance, bills_riders, month_balances
from apps.transport.scope import INVOICE_CREATE, REPORT_VIEW
from apps.transport.settings.services import transport_settings
from core.api.exceptions import DomainRuleViolation
from core.money import ZERO
from core.rbac.permissions import RbacUser, scope_queryset
from core.tenancy.context import require_current_tenant_id, tenant_atomic

logger = logging.getLogger(__name__)

NO_FEE_HEAD = "Choose a transport fee head in the transport settings first."
UNEXPECTED = "This student could not be billed because of an unexpected error. Try again."


@dataclass(frozen=True)
class RidersToBill:
    riders: list[MonthBalance]
    # Left out: an invoice run can still bill them, once a structure covers them.
    no_fee_structure: int
    # Left out: a ride of theirs has no price yet.
    no_price: int


class RefusedRider(TypedDict):
    student_id: str
    student_name: str
    admission_number: str
    reason: str


class BillRidersResult(TypedDict):
    billed: int
    nothing_owed: int
    refused: list[RefusedRider]


def assert_month_can_be_billed(month: datetime.date) -> None:
    """422 where Bill now would find nothing for anybody, whatever they rode."""
    if not bills_riders(require_current_tenant_id()):
        raise DomainRuleViolation({"non_field": NO_FEE_HEAD})
    starts_on = transport_settings().billing_starts_on
    if starts_on is not None and month < starts_on:
        raise DomainRuleViolation(
            {
                "month": (
                    f"Transport billing starts in {starts_on:%B %Y}. To bill {month:%B %Y}, first "
                    'move "First month to bill" back in the transport settings.'
                )
            }
        )


def _students(user: RbacUser, campus_id: uuid.UUID | None) -> QuerySet[Student]:
    """Whom ``user`` both reads in the report and may invoice."""
    # Not deleted ones: the per-student action does not find them either.
    students = Student.objects.alive()
    for permission in (REPORT_VIEW, INVOICE_CREATE):
        students = scope_queryset(students, user, permission=permission, **STUDENT_SCOPE)
    return students if campus_id is None else students.filter(campus_id=campus_id)


def riders_to_bill(
    user: RbacUser, *, month: datetime.date, campus_id: uuid.UUID | None
) -> RidersToBill:
    """The riders with a priced ride in ``month`` that no later invoice run bills."""
    assert_month_can_be_billed(month)
    riders: list[MonthBalance] = []
    no_fee_structure = no_price = 0
    for balance in month_balances(students=_students(user, campus_id), months=[month]):
        is_unbilled = balance.unbilled > ZERO
        if balance.no_price:
            no_price += 1
        # Before the structure: no run goes back for these, whatever covers them.
        elif balance.passed_over or (is_unbilled and balance.needs_bill_now):
            riders.append(balance)
        elif is_unbilled and balance.no_fee_structure:
            no_fee_structure += 1
    return RidersToBill(riders=riders, no_fee_structure=no_fee_structure, no_price=no_price)


def refusal_text(refusal: DomainRuleViolation) -> str:
    detail = refusal.detail
    return " ".join(map(str, detail.values())) if isinstance(detail, dict) else str(detail)


def bill_riders(
    *,
    tenant_id: uuid.UUID,
    user: RbacUser,
    actor_id: uuid.UUID,
    month: datetime.date,
    campus_id: uuid.UUID | None,
    on_rider: Callable[[int, int], None],
) -> BillRidersResult:
    """Bill each rider in a transaction of their own, so one refusal leaves the rest billed.

    Safe to repeat: whoever is billed already is no longer selected, and the per-student service
    bills only what is unbilled. ``on_rider`` gets how many are done, and of how many.
    """
    with tenant_atomic(tenant_id):
        riders = riders_to_bill(user, month=month, campus_id=campus_id).riders
    billed = 0
    refused: list[RefusedRider] = []
    for done, balance in enumerate(riders, start=1):
        student = balance.student
        reason = None
        try:
            with tenant_atomic(tenant_id):
                invoice = bill_charges_now(
                    student_id=student.pk,
                    session_id=balance.session.pk,
                    through=month,
                    actor_id=actor_id,
                )
        except DomainRuleViolation as refusal:
            reason = refusal_text(refusal)
        except Exception:
            logger.exception("bulk Bill now failed for student %s", student.pk)
            reason = UNEXPECTED
        else:
            billed += invoice is not None
        if reason is not None:
            refused.append(
                {
                    "student_id": str(student.pk),
                    "student_name": f"{student.first_name} {student.last_name}".strip(),
                    "admission_number": student.admission_number,
                    "reason": reason,
                }
            )
        on_rider(done, len(riders))
    return {
        "billed": billed,
        "nothing_owed": len(riders) - billed - len(refused),
        "refused": refused,
    }
