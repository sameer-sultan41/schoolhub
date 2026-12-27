"""What finance reports when a student leaves; `FeesFinanceConfig.ready()` registers it."""

from __future__ import annotations

from django.db.models import Count, Sum

from apps.fees_finance.services import FEATURE, unpaid_invoices
from apps.student_management.models import Student
from core.tenancy.features import is_feature_enabled


def student_clearance(student: Student) -> list[str]:
    """The unpaid invoices as one phrase. Fines and charges not invoiced yet are not counted."""
    if not is_feature_enabled(FEATURE, tenant_id=student.tenant_id):
        return []
    owed = unpaid_invoices(student_id=student.pk).aggregate(
        count=Count("pk"), total=Sum("balance_due")
    )
    if not owed["count"]:
        return []
    noun = "invoice" if owed["count"] == 1 else "invoices"
    return [f"{owed['count']} fee {noun} not fully paid, {owed['total']} still owed"]
