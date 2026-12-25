from __future__ import annotations

from collections.abc import Mapping

from rest_framework import serializers

from apps.library.members import services
from apps.library.models import LibraryMember, MemberStatus
from apps.library.scoping import may_reach_campus
from apps.library.serializers import READ_ONLY_FIELDS, _fk
from apps.library.settings.services import INT_BOUNDS
from apps.library.views import MEMBER_CREATE
from apps.student_management.models import Student

IDENTITY_FIXED = "A membership cannot change who it belongs to."


class LibraryMemberSerializer(serializers.ModelSerializer):
    student_id = _fk(Student, source="student", required=False, allow_null=True)
    user_id = serializers.UUIDField(required=False, allow_null=True)
    member_name = serializers.SerializerMethodField()
    max_books = serializers.IntegerField(
        required=False, help_text="Left out, the school's limit for the member type."
    )
    max_loan_days = serializers.IntegerField(
        required=False, help_text="Left out, the school's loan period for the member type."
    )

    class Meta:
        model = LibraryMember
        fields = (
            "id",
            "member_type",
            "student_id",
            "user_id",
            "member_name",
            "member_no",
            "max_books",
            "max_loan_days",
            "status",
            "joined_on",
            "created_at",
            "updated_at",
        )
        read_only_fields = (*READ_ONLY_FIELDS, "member_no", "joined_on")

    def get_member_name(self, member: LibraryMember) -> str:
        return member.person_name

    def to_internal_value(self, data):
        # Compared before the lookup, so an unknown id and another campus's student answer alike.
        if self.instance is not None and isinstance(data, Mapping) and "student_id" in data:
            sent = str(data["student_id"] or "").lower()
            if sent != str(self.instance.student_id or ""):
                raise serializers.ValidationError({"student_id": [IDENTITY_FIXED]})
        return super().to_internal_value(data)

    def validate_student_id(self, value: Student | None) -> Student | None:
        if value is None or self.instance is not None:
            return value
        user = self.context["request"].user
        # Another campus's student answers exactly as a missing one does.
        if value.deleted_at is not None or not may_reach_campus(
            user, MEMBER_CREATE, value.campus_id
        ):
            self.fields["student_id"].fail("does_not_exist", pk_value=value.pk)
        return value

    def validate(self, attrs: dict) -> dict:
        if self.instance is None:
            member_type = attrs["member_type"]
            errors = services.identity_errors(
                member_type, attrs.get("student"), attrs.get("user_id")
            )
            if attrs.get("status", MemberStatus.ACTIVE) != MemberStatus.ACTIVE:
                errors["status"] = "A new membership is active."
        else:
            member_type = self.instance.member_type
            errors = self._changed_identity(attrs)

        for name, setting in services.limit_setting_names(member_type).items():
            low, high = INT_BOUNDS[setting]
            if name in attrs and not low <= attrs[name] <= high:
                errors[name] = f"Enter a number from {low} to {high}."
        if errors:
            raise serializers.ValidationError(errors)
        return attrs

    def _changed_identity(self, attrs: dict) -> dict[str, str]:
        """Errors for an identity field sent with a value other than the stored one."""
        stored = {
            "member_type": ("member_type", self.instance.member_type),
            "user_id": ("user_id", self.instance.user_id),
        }
        return {
            field: IDENTITY_FIXED
            for name, (field, value) in stored.items()
            if name in attrs and attrs[name] != value
        }

    def create(self, validated_data: dict) -> LibraryMember:
        return services.create_member(
            member_type=validated_data["member_type"],
            student=validated_data.get("student"),
            user_id=validated_data.get("user_id"),
            max_books=validated_data.get("max_books"),
            max_loan_days=validated_data.get("max_loan_days"),
            actor_id=validated_data["created_by"],
        )

    def update(self, instance: LibraryMember, validated_data: dict) -> LibraryMember:
        # Sent back unchanged by an edit form; `validate` refused any change.
        for name in ("member_type", "student", "user_id"):
            validated_data.pop(name, None)
        return services.update_member(instance, **validated_data)
