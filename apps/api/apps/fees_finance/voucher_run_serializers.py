"""Wire shapes of the voucher run (fees-finance.md §16)."""

from __future__ import annotations

from rest_framework import serializers

from apps.fees_finance.models import FeeInvoice
from apps.fees_finance.serializers import IssueVoucherSerializer


class IssueVoucherRunSerializer(IssueVoucherSerializer):
    """`POST /vouchers:issue-run`. Provider and validity are the single issue's own fields."""

    academic_session_id = serializers.UUIDField()
    # Exact text, as `GET /voucher-run-periods` lists it, so nothing is trimmed.
    period_label = serializers.CharField(
        max_length=FeeInvoice._meta.get_field("period_label").max_length, trim_whitespace=False
    )
    class_id = serializers.UUIDField(required=False)
    section_id = serializers.UUIDField(required=False)


class VoucherRunPeriodQuerySerializer(serializers.Serializer):
    academic_session_id = serializers.UUIDField()


class VoucherRunPeriodSerializer(serializers.Serializer):
    period_label = serializers.CharField()
    invoice_count = serializers.IntegerField()
