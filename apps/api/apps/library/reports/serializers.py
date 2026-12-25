"""`/library-reports/{kind}`: the filters each report takes, its rows and its totals."""

from __future__ import annotations

import datetime
from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.library.models import MemberType
from apps.library.reports.filters import ReportFilters
from apps.library.reports.services.overdue import AGEING_BUCKETS, ageing_bucket
from apps.library.reports.services.utilization import UtilizationView
from apps.library.settings.services import MONEY_PLACES
from apps.library.titles.serializers import EXPORT_FORMATS
from core.api.pagination import PageNumberPagination

#: The period of a report asked for without dates, today included.
DEFAULT_PERIOD_DAYS = 30
#: Audits are yearly or termly, so a month would usually show none.
DEFAULT_AUDIT_PERIOD_DAYS = 365

FILTER_NAMES = (
    "campus_id",
    "category_id",
    "class_id",
    "member_type",
    "start_date",
    "end_date",
    "view",
)
#: A total can have more digits than the fines it adds up.
TOTAL_DIGITS = 20
PAGE_KEYS = {
    PageNumberPagination.page_query_param,
    PageNumberPagination.page_size_query_param,
}
AGEING_CHOICES = [(name, name) for name in AGEING_BUCKETS]


def _money() -> serializers.DecimalField:
    return serializers.DecimalField(max_digits=TOTAL_DIGITS, decimal_places=MONEY_PLACES)


def _loss_rate() -> serializers.DecimalField:
    return serializers.DecimalField(
        max_digits=5,
        decimal_places=4,
        allow_null=True,
        help_text="Missing copies as a share of those expected; null when none were expected.",
    )


# -- queries ---------------------------------------------------------------------------------


class ReportQuerySerializer(serializers.Serializer):
    campus_id = serializers.UUIDField(
        required=False, help_text="Only copies of this campus, without those every campus shares."
    )
    category_id = serializers.UUIDField(required=False, help_text="Includes its subcategories.")

    def validate(self, attrs: dict) -> dict:
        # An ignored misspelt filter would give the unfiltered report.
        refused = set(self.initial_data) - set(self.fields) - PAGE_KEYS
        if refused:
            raise serializers.ValidationError(
                dict.fromkeys(refused, "This report does not take this filter.")
            )
        start, end = attrs.get("start_date"), attrs.get("end_date")
        if (start is None) != (end is None):
            missing = "start_date" if start is None else "end_date"
            raise serializers.ValidationError({missing: "Give both dates, or neither."})
        if start is not None and end is not None and start > end:
            raise serializers.ValidationError({"end_date": "The period ends before it starts."})
        return attrs

    def filters(self, *, today: datetime.date) -> ReportFilters:
        chosen: dict[str, Any] = {name: self.validated_data.get(name) for name in FILTER_NAMES}
        return ReportFilters(as_of=today, **chosen)


class _PeriodQuerySerializer(ReportQuerySerializer):
    default_period_days = DEFAULT_PERIOD_DAYS

    start_date = serializers.DateField(
        required=False,
        help_text=f"With `end_date`, or neither for the last {DEFAULT_PERIOD_DAYS} days.",
    )
    end_date = serializers.DateField(required=False, help_text="This day is included.")

    def filters(self, *, today: datetime.date) -> ReportFilters:
        start = today - datetime.timedelta(days=self.default_period_days - 1)
        self.validated_data.setdefault("start_date", start)
        self.validated_data.setdefault("end_date", today)
        return super().filters(today=today)


class _BorrowerQuerySerializer(serializers.Serializer):
    class_id = serializers.UUIDField(
        required=False, help_text="Only students who are in this class now."
    )
    member_type = serializers.ChoiceField(choices=MemberType.choices, required=False)


class CirculationQuerySerializer(_BorrowerQuerySerializer, _PeriodQuerySerializer):
    pass


class OverdueQuerySerializer(_BorrowerQuerySerializer, ReportQuerySerializer):
    pass


class UtilizationQuerySerializer(_PeriodQuerySerializer):
    view = serializers.ChoiceField(
        choices=UtilizationView.choices,
        default=UtilizationView.MOST_ISSUED.value,
        help_text="Which titles are listed. The totals cover all of them.",
    )


class StockAuditReportQuerySerializer(_PeriodQuerySerializer):
    default_period_days = DEFAULT_AUDIT_PERIOD_DAYS

    campus_id = serializers.UUIDField(
        required=False, help_text="Only audits of this campus, without whole-school ones."
    )
    category_id = serializers.UUIDField(
        required=False, help_text="Only audits of this category or one of its subcategories."
    )
    start_date = serializers.DateField(
        required=False,
        help_text=(
            "Audits closed from this day. With `end_date`, or neither for the last "
            f"{DEFAULT_AUDIT_PERIOD_DAYS} days."
        ),
    )
    end_date = serializers.DateField(required=False, help_text="This day is included.")


class _ExportSerializer(serializers.Serializer):
    format = serializers.ChoiceField(choices=EXPORT_FORMATS, required=False, default="csv")


class CirculationExportSerializer(_ExportSerializer, CirculationQuerySerializer):
    pass


class OverdueExportSerializer(_ExportSerializer, OverdueQuerySerializer):
    pass


class UtilizationExportSerializer(_ExportSerializer, UtilizationQuerySerializer):
    pass


class StockAuditExportSerializer(_ExportSerializer, StockAuditReportQuerySerializer):
    pass


# -- rows and totals -------------------------------------------------------------------------


class _CirculationGroupSerializer(serializers.Serializer):
    month = serializers.DateField(help_text="The first day of the month.")
    member_type = serializers.ChoiceField(choices=MemberType.choices)
    class_id = serializers.UUIDField(allow_null=True)
    class_name = serializers.CharField(
        allow_null=True, help_text="The student's class now, not when the book was borrowed."
    )


class _CirculationCountsSerializer(serializers.Serializer):
    issues = serializers.IntegerField()
    returns = serializers.IntegerField()
    lost = serializers.IntegerField()
    renewals_of_issued_loans = serializers.IntegerField(
        help_text="Renewals so far of the loans issued in the period, whenever they were renewed."
    )


class CirculationRowSerializer(_CirculationGroupSerializer, _CirculationCountsSerializer):
    pass


class CirculationTotalsSerializer(_CirculationCountsSerializer):
    pass


# Loans need `overdue_report`'s annotations, and the context needs `as_of`.
class OverdueRowSerializer(serializers.Serializer):
    book_issue_id = serializers.UUIDField(source="pk")
    book_title = serializers.CharField(source="book_copy.book_title.title")
    accession_no = serializers.CharField(source="book_copy.accession_no")
    campus_name = serializers.CharField(source="book_copy.campus.name", allow_null=True)
    member_no = serializers.CharField(source="library_member.member_no")
    member_name = serializers.CharField(source="library_member.person_name")
    member_type = serializers.ChoiceField(
        source="library_member.member_type", choices=MemberType.choices
    )
    class_name = serializers.CharField(source="active_class_name", allow_null=True)
    issued_on = serializers.DateField()
    due_on = serializers.DateField()
    days_late = serializers.SerializerMethodField()
    ageing_bucket = serializers.SerializerMethodField()
    pending_fines = _money()

    def get_days_late(self, loan) -> int:
        return (self.context["as_of"] - loan.due_on).days

    @extend_schema_field(serializers.ChoiceField(choices=AGEING_CHOICES))
    def get_ageing_bucket(self, loan) -> str:
        return ageing_bucket(self.get_days_late(loan))


class AgeingTotalsSerializer(serializers.Serializer):
    days_1_7 = serializers.IntegerField()
    days_8_30 = serializers.IntegerField()
    days_31_plus = serializers.IntegerField()


class LibraryFineStatusTotalSerializer(serializers.Serializer):
    count = serializers.IntegerField()
    amount = _money()


class LibraryFineTotalsSerializer(serializers.Serializer):
    pending = LibraryFineStatusTotalSerializer()
    posted = LibraryFineStatusTotalSerializer()
    paid = LibraryFineStatusTotalSerializer()
    waived = LibraryFineStatusTotalSerializer()


class OverdueTotalsSerializer(serializers.Serializer):
    overdue_loans = serializers.IntegerField()
    ageing = AgeingTotalsSerializer()
    fines = LibraryFineTotalsSerializer(
        help_text="Every library fine, on returned and lost books too, by the status shown."
    )


class UtilizationRowSerializer(serializers.Serializer):
    book_title_id = serializers.UUIDField(source="pk")
    title = serializers.CharField()
    authors = serializers.CharField()
    book_category_name = serializers.CharField(source="book_category.name", allow_null=True)
    copies_held = serializers.IntegerField(help_text="Without lost and withdrawn copies.")
    issues = serializers.IntegerField()


class UtilizationTotalsSerializer(serializers.Serializer):
    total_issues = serializers.IntegerField()
    titles_issued = serializers.IntegerField()
    idle_titles = serializers.IntegerField(help_text="Titles in stock with no issue.")
    titles_in_stock = serializers.IntegerField()
    copies_in_stock = serializers.IntegerField()
    active_students = serializers.IntegerField(help_text="Active students who are in a class now.")
    active_student_issues = serializers.IntegerField(help_text="Loans issued to those students.")
    issues_per_active_student = serializers.DecimalField(
        max_digits=12, decimal_places=2, allow_null=True, help_text="Null without active students."
    )


class _StockAuditCountsSerializer(serializers.Serializer):
    expected = serializers.IntegerField()
    scanned = serializers.IntegerField()
    missing = serializers.IntegerField()
    marked_lost = serializers.IntegerField()
    marked_withdrawn = serializers.IntegerField()
    loss_rate = _loss_rate()


class _StockAuditSerializer(serializers.Serializer):
    stock_audit_id = serializers.UUIDField()
    campus_name = serializers.CharField(allow_null=True, help_text="Null for the whole school.")
    book_category_name = serializers.CharField(
        allow_null=True, help_text="Null for every category."
    )
    closed_on = serializers.DateField()


class StockAuditReportRowSerializer(_StockAuditSerializer, _StockAuditCountsSerializer):
    pass


class StockAuditReportTotalsSerializer(_StockAuditCountsSerializer):
    audits = serializers.IntegerField()


# -- the envelope ----------------------------------------------------------------------------


class LibraryReportPaginationSerializer(serializers.Serializer):
    page = serializers.IntegerField()
    page_size = serializers.IntegerField()
    total_count = serializers.IntegerField()
    total_pages = serializers.IntegerField()


class LibraryReportMetaSerializer(serializers.Serializer):
    pagination = LibraryReportPaginationSerializer()
