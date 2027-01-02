"""Wire shapes of the voucher run (fees-finance.md §16)."""

from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.fees_finance.models import FeeInvoice
from apps.fees_finance.serializers import IssueVoucherSerializer

PERIOD_OR_CHARGES = "Send either period_label or charges_only: true, and not both."


class IssueVoucherRunSerializer(IssueVoucherSerializer):
    """`POST /vouchers:issue-run`. Provider and validity are the single issue's own fields."""

    academic_session_id = serializers.UUIDField()
    # Exact text, as `GET /voucher-run-periods` lists it, so nothing is trimmed.
    period_label = serializers.CharField(
        max_length=FeeInvoice._meta.get_field("period_label").max_length,
        trim_whitespace=False,
        required=False,
        help_text="One billing period. Required unless `charges_only` is true.",
    )
    charges_only = serializers.BooleanField(
        default=False, help_text="Every invoice Bill now made, instead of one period's."
    )
    class_id = serializers.UUIDField(required=False)
    section_id = serializers.UUIDField(required=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        attrs = super().validate(attrs)
        if attrs["charges_only"] == ("period_label" in attrs):
            raise serializers.ValidationError({"period_label": PERIOD_OR_CHARGES})
        return attrs


class VoucherRunPeriodQuerySerializer(serializers.Serializer):
    academic_session_id = serializers.UUIDField()


class VoucherRunPeriodSerializer(serializers.Serializer):
    period_label = serializers.CharField(
        allow_null=True, help_text="Null on the `charges_only` row, which has no one label."
    )
    charges_only = serializers.BooleanField(
        help_text="The invoices Bill now made, in one row: ask for them with `charges_only`."
    )
    invoice_count = serializers.IntegerField()
