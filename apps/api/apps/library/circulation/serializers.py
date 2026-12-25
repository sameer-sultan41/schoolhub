from __future__ import annotations

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.library.circulation.services import loan_status_on, school_today
from apps.library.models import BookIssue, LibraryMember, LoanStatus, ReturnCondition
from apps.library.scoping import may_reach_campus
from apps.library.serializers import READ_ONLY_FIELDS, _fk
from apps.library.views import LOAN_ISSUE

OVERRIDE_REASON_MAX_LENGTH = 500


@extend_schema_field(
    {
        # Two schemas, because spectacular drops "" from a property's own enum.
        "oneOf": [
            {"type": "string", "enum": ReturnCondition.values},
            {"type": "string", "enum": [""]},
        ]
    }
)
class ReturnConditionOrBlankField(serializers.CharField):
    """Blank until the book is returned."""


def shown_loan_status(loan: BookIssue, context: dict[str, Any]) -> str:
    """`loan`'s status today. The school's date is read once per response: every row of a list
    shares its serializer's context."""
    if "school_today" not in context:
        context["school_today"] = school_today()
    return loan_status_on(loan, context["school_today"])


class BookIssueSerializer(serializers.ModelSerializer):
    """A loan as the API shows it; every write goes through a colon-action."""

    book_copy_id = serializers.UUIDField(read_only=True)
    accession_no = serializers.CharField(source="book_copy.accession_no", read_only=True)
    book_title_id = serializers.UUIDField(source="book_copy.book_title_id", read_only=True)
    book_title = serializers.CharField(source="book_copy.book_title.title", read_only=True)
    member_id = serializers.UUIDField(source="library_member_id", read_only=True)
    member_no = serializers.CharField(source="library_member.member_no", read_only=True)
    member_name = serializers.CharField(source="library_member.person_name", read_only=True)
    student_id = serializers.UUIDField(
        source="library_member.student_id", read_only=True, allow_null=True
    )
    status = serializers.SerializerMethodField()
    condition_on_return = ReturnConditionOrBlankField(read_only=True)

    class Meta:
        model = BookIssue
        fields = (
            "id",
            "book_copy_id",
            "accession_no",
            "book_title_id",
            "book_title",
            "member_id",
            "member_no",
            "member_name",
            "student_id",
            "issued_on",
            "due_on",
            "returned_on",
            "renewals_count",
            "status",
            "condition_on_return",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            *READ_ONLY_FIELDS,
            "issued_on",
            "due_on",
            "returned_on",
            "renewals_count",
        )

    @extend_schema_field(serializers.ChoiceField(choices=LoanStatus.choices))
    def get_status(self, loan: BookIssue) -> str:
        return shown_loan_status(loan, self.context)


class IssueCopySerializer(serializers.Serializer):
    member_id = _fk(LibraryMember, source="member")
    due_on = serializers.DateField(
        required=False, allow_null=True, help_text="Left out, the member's own loan period."
    )
    override_reason = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        max_length=OVERRIDE_REASON_MAX_LENGTH,
        help_text="Required with a due date other than the usual one.",
    )

    def validate_member_id(self, value: LibraryMember) -> LibraryMember:
        user = self.context["request"].user
        campus_id = value.student.campus_id if value.student is not None else None
        # Another campus's member answers exactly as a missing one does.
        if value.deleted_at is not None or not may_reach_campus(user, LOAN_ISSUE, campus_id):
            self.fields["member_id"].fail("does_not_exist", pk_value=value.pk)
        return value


class ReturnCopySerializer(serializers.Serializer):
    condition = serializers.ChoiceField(choices=ReturnCondition.choices)
