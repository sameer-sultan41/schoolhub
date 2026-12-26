"""Serializers for a staff member's roles (module doc §16)."""

from __future__ import annotations

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.school_organization.models import Campus
from apps.staff_management.serializers import _fk
from core.rbac.models import RecordScope, Role, UserRole
from core.rbac.role_assignments import (
    AssignableScope,
    OfficeReach,
    grantable_scopes,
    may_manage,
    office_reach,
)


def _office_reach(context: dict[str, Any]) -> OfficeReach:
    """The caller's, read once for all the rows that share ``context``."""
    if "office_reach" not in context:
        context["office_reach"] = office_reach(context["request"].user)
    return context["office_reach"]


class RoleScopeSerializer(serializers.Serializer):
    """A record scope as a request states it: always named, with a campus only for `campus`."""

    scope = serializers.ChoiceField(choices=AssignableScope.choices)
    campus_id = _fk(Campus, required=False, allow_null=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        campus = attrs.pop("campus_id", None)
        if attrs["scope"] == AssignableScope.CAMPUS:
            if campus is None or campus.deleted_at is not None:
                raise serializers.ValidationError({"campus_id": "Choose a campus for this scope."})
        elif campus is not None:
            raise serializers.ValidationError(
                {"campus_id": "Only the campus scope takes a campus."}
            )
        attrs["campus_id"] = campus.pk if campus else None
        return attrs


class StaffRoleGrantSerializer(RoleScopeSerializer):
    """A role to give, and its record scope."""

    role_id = serializers.UUIDField()


class AssignableRoleSerializer(serializers.ModelSerializer):
    """A role this school may give its staff, and what this caller may do with it."""

    grantable_scopes = serializers.SerializerMethodField(
        help_text="The scopes the caller may give this role at; empty when they may not give it."
    )

    class Meta:
        model = Role
        fields = ("id", "slug", "name", "description", "grantable_scopes")
        read_only_fields = fields

    @extend_schema_field(
        serializers.ListField(child=serializers.ChoiceField(choices=AssignableScope.choices))
    )
    def get_grantable_scopes(self, role: Role) -> list[str]:
        actor = self.context["request"].user
        scopes = grantable_scopes(actor, role, _office_reach(self.context))
        return [scope.value for scope in scopes]


class StaffRoleSerializer(serializers.ModelSerializer):
    """One role a staff member holds, with its record scope."""

    role_id = serializers.UUIDField(read_only=True)
    role_slug = serializers.CharField(source="role.slug", read_only=True)
    role_name = serializers.CharField(source="role.name", read_only=True)
    scope = serializers.ChoiceField(choices=RecordScope.choices, read_only=True)
    campus_id = serializers.UUIDField(source="scope_ref", read_only=True, allow_null=True)
    # An annotation: `scope_ref` is a plain UUID, not a foreign key.
    campus_name = serializers.CharField(read_only=True, allow_null=True)
    can_manage = serializers.SerializerMethodField(
        help_text="Whether the caller may change or remove this role."
    )

    class Meta:
        model = UserRole
        fields = (
            "id",
            "role_id",
            "role_slug",
            "role_name",
            "scope",
            "campus_id",
            "campus_name",
            "can_manage",
            "created_at",
        )
        read_only_fields = fields

    def get_can_manage(self, assignment: UserRole) -> bool:
        actor = self.context["request"].user
        return may_manage(assignment, actor=actor, office=_office_reach(self.context))
