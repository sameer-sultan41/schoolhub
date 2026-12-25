from __future__ import annotations

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.library.circulation.serializers import shown_loan_status
from apps.library.models import (
    CHARGEABLE_FINE_TYPES,
    BookIssue,
    LibraryFine,
    LoanStatus,
    ShownFineStatus,
)
from apps.library.scoping import may_reach_campus
from apps.library.serializers import _fk
from apps.library.settings.services import MIN_LIMIT, MONEY_DIGITS, MONEY_PLACES
from apps.library.views import FINE_CREATE, FINE_VIEW

WAIVE_REASON_MAX_LENGTH = 500


def _amount() -> serializers.DecimalField:
    return serializers.DecimalField(
        max_digits=MONEY_DIGITS, decimal_places=MONEY_PLACES, min_value=MIN_LIMIT
    )


# Reads `shown_status`, so rows need `with_shown_status`.
class PortalLibraryFineSerializer(serializers.ModelSerializer):
    """A fine as a student or guardian sees it: not who set its amount or waived it, nor why."""

    book_issue_id = serializers.UUIDField(read_only=True)
    accession_no = serializers.CharField(source="book_issue.book_copy.accession_no", read_only=True)
    book_title = serializers.CharField(
        source="book_issue.book_copy.book_title.title", read_only=True
    )
    member_id = serializers.UUIDField(source="library_member_id", read_only=True)
    member_no = serializers.CharField(source="library_member.member_no", read_only=True)
    member_name = serializers.CharField(source="library_member.person_name", read_only=True)
    student_id = serializers.UUIDField(
        source="library_member.student_id", read_only=True, allow_null=True
    )
    status = serializers.ChoiceField(
        source="shown_status",
        choices=ShownFineStatus.choices,
        read_only=True,
        help_text="A posted fine is `paid` or `waived` once finance says so.",
    )
    posted_fine_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = LibraryFine
        fields = [
            "id",
            "book_issue_id",
            "accession_no",
            "book_title",
            "member_id",
            "member_no",
            "member_name",
            "student_id",
            "fine_type",
            "amount",
            "status",
            "posted_fine_id",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields


class LibraryFineSerializer(PortalLibraryFineSerializer):
    """A fine as staff see it."""

    loan_status = serializers.SerializerMethodField()
    assessed_by_id = serializers.UUIDField(read_only=True, allow_null=True)
    waived_by_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta(PortalLibraryFineSerializer.Meta):
        fields = [
            *PortalLibraryFineSerializer.Meta.fields,
            "loan_status",
            "assessed_by_id",
            "waived_by_id",
            "waived_reason",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.ChoiceField(choices=LoanStatus.choices))
    def get_loan_status(self, fine: LibraryFine) -> str:
        return shown_loan_status(fine.book_issue, self.context)


class AssessFineSerializer(serializers.Serializer):
    book_issue_id = _fk(BookIssue)
    fine_type = serializers.ChoiceField(
        choices=CHARGEABLE_FINE_TYPES,
        help_text="`damage` for a returned loan or `lost` for a lost one.",
    )
    amount = _amount()

    def validate_book_issue_id(self, value: BookIssue) -> BookIssue:
        user = self.context["request"].user
        campus_id = value.book_copy.campus_id
        if value.is_deleted or not all(
            may_reach_campus(user, key, campus_id) for key in (FINE_CREATE, FINE_VIEW)
        ):
            self.fields["book_issue_id"].fail("does_not_exist", pk_value=value.pk)
        return value


class UpdateFineSerializer(serializers.Serializer):
    amount = _amount()


class WaiveFineSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=WAIVE_REASON_MAX_LENGTH)
