"""Serializers for `/library-settings`."""

from __future__ import annotations

from decimal import Decimal

from rest_framework import serializers

from apps.library.numbering import MAX_PATTERN_LENGTH, PATTERN_RULE, is_valid_pattern
from apps.library.settings import services


def _bounded(name: str) -> serializers.IntegerField:
    low, high = services.INT_BOUNDS[name]
    return serializers.IntegerField(required=False, min_value=low, max_value=high)


def _limit(help_text: str) -> serializers.DecimalField:
    return serializers.DecimalField(
        max_digits=services.MONEY_DIGITS,
        decimal_places=services.MONEY_PLACES,
        min_value=services.MIN_LIMIT,
        required=False,
        allow_null=True,
        help_text=help_text,
    )


def _money_out(**kwargs) -> serializers.DecimalField:
    return serializers.DecimalField(
        max_digits=services.MONEY_DIGITS,
        decimal_places=services.MONEY_PLACES,
        read_only=True,
        **kwargs,
    )


class FineFeeHeadOptionSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    code = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)


class LibrarySettingsSerializer(serializers.Serializer):
    """`GET /library-settings`: the effective policy, defaults applied."""

    student_max_books = serializers.IntegerField(read_only=True)
    staff_max_books = serializers.IntegerField(read_only=True)
    student_loan_days = serializers.IntegerField(read_only=True)
    staff_loan_days = serializers.IntegerField(read_only=True)
    max_renewals = serializers.IntegerField(read_only=True)
    overdue_rate_per_day = _money_out()
    grace_days = serializers.IntegerField(read_only=True)
    overdue_fine_cap = _money_out(allow_null=True)
    blocking_threshold = _money_out(allow_null=True)
    reminder_days_before = serializers.ListField(child=serializers.IntegerField(), read_only=True)
    fine_fee_head_id = serializers.UUIDField(read_only=True, allow_null=True)
    accession_pattern = serializers.CharField(read_only=True)
    member_no_pattern = serializers.CharField(read_only=True)
    fine_fee_head_options = FineFeeHeadOptionSerializer(
        many=True,
        read_only=True,
        help_text="Active fine-category fee heads; empty while fees & finance is off.",
    )


class LibrarySettingsUpdateSerializer(serializers.Serializer):
    """`PATCH /library-settings`: any subset of the keys."""

    student_max_books = _bounded("student_max_books")
    staff_max_books = _bounded("staff_max_books")
    student_loan_days = _bounded("student_loan_days")
    staff_loan_days = _bounded("staff_loan_days")
    max_renewals = _bounded("max_renewals")
    overdue_rate_per_day = serializers.DecimalField(
        max_digits=services.MONEY_DIGITS,
        decimal_places=services.MONEY_PLACES,
        min_value=Decimal("0"),
        required=False,
        help_text="Charged to students only; 0 charges nobody.",
    )
    grace_days = _bounded("grace_days")
    overdue_fine_cap = _limit("The most one overdue fine can reach; null for no cap.")
    blocking_threshold = _limit("Unpaid fines at which borrowing stops; null never blocks.")
    reminder_days_before = serializers.ListField(
        child=serializers.IntegerField(
            min_value=services.REMINDER_DAY_BOUNDS[0], max_value=services.REMINDER_DAY_BOUNDS[1]
        ),
        max_length=services.MAX_REMINDERS,
        required=False,
        help_text="Days before the due date to remind the borrower; 0 is the due date.",
    )
    fine_fee_head_id = serializers.UUIDField(required=False, allow_null=True)
    accession_pattern = serializers.CharField(
        required=False, max_length=MAX_PATTERN_LENGTH, help_text=PATTERN_RULE
    )
    member_no_pattern = serializers.CharField(
        required=False, max_length=MAX_PATTERN_LENGTH, help_text=PATTERN_RULE
    )

    def validate_accession_pattern(self, value: str) -> str:
        return self._valid_pattern(value)

    def validate_member_no_pattern(self, value: str) -> str:
        return self._valid_pattern(value)

    def _valid_pattern(self, value: str) -> str:
        if not is_valid_pattern(value):
            raise serializers.ValidationError(PATTERN_RULE)
        # Typed and scanned numbers have their spaces collapsed; a generated one has to match.
        return " ".join(value.split())
