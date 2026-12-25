"""Request handling for `/staff-assignable-roles` and `/staff/{id}/roles` (module doc §16).

All under `staff.staff.update`, the key `:invite` gives roles under. The record scope is the
staff member's own row's (`get_staff`), so the role tables need none; which roles a caller may
give is `core.rbac.role_assignments`' rule.
"""

from __future__ import annotations

from django.db.models import OuterRef, Subquery
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.response import Response

from apps.school_organization.models import Campus
from apps.staff_management.models import Staff
from apps.staff_management.services import lock_staff_row, staff_account
from apps.staff_management.staff_roles.serializers import (
    AssignableRoleSerializer,
    RoleScopeSerializer,
    StaffRoleGrantSerializer,
    StaffRoleSerializer,
)
from apps.staff_management.staff_roles.services import (
    account_for_role_change,
    assignment_state,
    record_role_change,
)
from apps.staff_management.views import _NestedUnderStaffMixin, _StaffModuleViewSetMixin
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse
from core.rbac.models import Role, UserRole
from core.rbac.role_assignments import (
    assign_role,
    assignable_roles,
    change_role_scope,
    live_assignments,
    remove_role,
)

ROLE_REFUSALS = {
    403: OpenApiResponse(
        description="The role holds a permission the caller doesn't, or is a "
        "student's or guardian's"
    ),
    409: OpenApiResponse(
        description="role_already_assigned, own_last_role, last_school_owner, email_in_use, or "
        "the staff member has exited"
    ),
    422: OpenApiResponse(description="An unknown role, or a staff member with no account yet"),
}


class AssignableRoleViewSet(
    _StaffModuleViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    """The roles a school may give its staff, each with the scopes this caller may give it at."""

    queryset = Role.objects
    serializer_class = AssignableRoleSerializer
    pagination_class = PageNumberPagination
    ordering_fields = ["name"]
    ordering = ["name", "id"]
    scope_campus_field = None
    required_feature = "module.staff"
    required_permission = "staff.staff.update"

    def get_queryset(self):
        """The mixin's queryset replaced: `roles` has no RLS, so the service names the school."""
        return assignable_roles(self.request.tenant.pk).prefetch_related("permissions")


class StaffRoleViewSet(
    _NestedUnderStaffMixin,
    _StaffModuleViewSetMixin,
    mixins.ListModelMixin,
    viewsets.GenericViewSet,
):
    """The roles one staff member's account holds."""

    queryset = UserRole.objects
    serializer_class = StaffRoleSerializer
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at"]
    ordering = ["created_at", "id"]
    scope_campus_field = None
    own_row_in_reach = False
    required_feature = "module.staff"
    required_permission = "staff.staff.update"
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        """The mixin's queryset replaced: `user_roles` has no RLS and no campus."""
        return self._roles_of(self.get_staff())

    def _roles_of(self, staff: Staff):
        user = staff_account(staff)
        if user is None:
            return UserRole.objects.none()
        campus = Campus.objects.filter(pk=OuterRef("scope_ref"))
        return (
            live_assignments(user)
            .prefetch_related("role__permissions")
            .annotate(campus_name=Subquery(campus.values("name")[:1]))
        )

    def _locked_staff(self) -> Staff:
        """The staff row, locked, then read again in the caller's scope (L203)."""
        lock_staff_row(self.get_staff().pk)
        return self.get_staff()

    def _shown(self, staff: Staff, assignment: UserRole):
        return self.get_serializer(self._roles_of(staff).get(pk=assignment.pk)).data

    @extend_schema(
        summary="Give this staff member a role",
        request=StaffRoleGrantSerializer,
        responses={201: StaffRoleSerializer, **ROLE_REFUSALS},
    )
    def create(self, request, *args, **kwargs) -> Response:
        staff = self._locked_staff()
        payload = StaffRoleGrantSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        assignment = assign_role(
            user=account_for_role_change(staff), actor=request.user, **payload.validated_data
        )
        record_role_change(request, "create", assignment, after=assignment_state(assignment))
        return ActionResponse.ok(self._shown(staff, assignment), status=201)

    @extend_schema(
        summary="Change the record scope of a role this staff member holds",
        request=RoleScopeSerializer,
        responses={200: StaffRoleSerializer, **ROLE_REFUSALS},
    )
    def partial_update(self, request, *args, **kwargs) -> Response:
        staff = self._locked_staff()
        assignment = self.get_object()
        payload = RoleScopeSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        account_for_role_change(staff)
        before = assignment_state(assignment)
        changed = change_role_scope(assignment, actor=request.user, **payload.validated_data)
        after = assignment_state(changed)
        if after != before:
            record_role_change(request, "update", changed, before=before, after=after)
        return ActionResponse.ok(self._shown(staff, changed))

    @extend_schema(
        summary="Take a role away from this staff member",
        responses={204: None, **ROLE_REFUSALS},
    )
    def destroy(self, request, *args, **kwargs) -> Response:
        staff = self._locked_staff()
        assignment = self.get_object()
        account_for_role_change(staff)
        before = assignment_state(assignment)
        remove_role(assignment, actor=request.user)
        record_role_change(request, "delete", assignment, before=before)
        return Response(status=204)
