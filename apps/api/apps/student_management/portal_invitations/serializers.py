"""Response shapes for `/guardian-invitations`."""

from __future__ import annotations

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.student_management.models import Guardian
from apps.student_management.portal_accounts.serializers import PortalStatusField
from apps.student_management.portal_invitations.review import (
    MAX_GUARDIANS_PER_SEND,
    InviteProblem,
    InviteState,
)


class InvitationChildSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField()
    class_name = serializers.CharField(allow_null=True, help_text="Null when not enrolled now.")
    section_name = serializers.CharField(allow_null=True)
    has_portal_access = serializers.BooleanField(
        help_text="False when the account does not open this child's record."
    )


class GuardianInvitationSerializer(serializers.ModelSerializer):
    version = serializers.CharField(
        read_only=True, help_text="Send it back with the id: it changes with what was reviewed."
    )
    children = InvitationChildSerializer(
        many=True, read_only=True, help_text="The guardian's children you can see."
    )
    has_other_children = serializers.BooleanField(
        read_only=True, help_text="The account also opens a child you cannot see."
    )
    portal_status = PortalStatusField()
    state = serializers.ChoiceField(
        choices=InviteState.choices, source="invite_state", read_only=True
    )
    problem = serializers.SerializerMethodField()

    class Meta:
        model = Guardian
        fields = [
            "id",
            "version",
            "first_name",
            "last_name",
            "email",
            "phone",
            "children",
            "has_other_children",
            "portal_status",
            "state",
            "problem",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.ChoiceField(choices=InviteProblem.choices, allow_null=True))
    def get_problem(self, guardian: Any) -> str | None:
        return guardian.invite_problem or None


def _counts(name: str, choices: type[InviteState] | type[InviteProblem]) -> type:
    fields = {value: serializers.IntegerField() for value in choices.values}
    return type(name, (serializers.Serializer,), fields)


class InvitationSummarySerializer(serializers.Serializer):
    states = _counts("InvitationStateCountsSerializer", InviteState)()
    problems = _counts("InvitationProblemCountsSerializer", InviteProblem)()


class SelectedGuardianSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    version = serializers.CharField(max_length=64)


class SelectionItemSerializer(SelectedGuardianSerializer):
    has_other_children = serializers.BooleanField(
        help_text="The account also opens a child you cannot see."
    )


class BulkInvitationRequestSerializer(serializers.Serializer):
    guardians = SelectedGuardianSerializer(
        many=True, allow_empty=False, max_length=MAX_GUARDIANS_PER_SEND
    )

    def validate_guardians(self, guardians: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if len({guardian["id"] for guardian in guardians}) != len(guardians):
            raise serializers.ValidationError("A guardian is in the list twice.")
        return guardians


class InvitationSelectionSerializer(serializers.Serializer):
    items = SelectionItemSerializer(many=True)
    total = serializers.IntegerField()
