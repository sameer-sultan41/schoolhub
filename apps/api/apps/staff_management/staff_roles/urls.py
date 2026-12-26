"""Routes for `/staff-assignable-roles` and `/staff/{staff_pk}/roles` (module doc §16)."""

from __future__ import annotations

from django.urls import path

from apps.staff_management.staff_roles.viewset import AssignableRoleViewSet, StaffRoleViewSet

urlpatterns = [
    path(
        "staff-assignable-roles",
        AssignableRoleViewSet.as_view({"get": "list"}),
        name="staff-assignable-roles",
    ),
    path(
        "staff/<uuid:staff_pk>/roles",
        StaffRoleViewSet.as_view({"get": "list", "post": "create"}),
        name="staff-roles-list",
    ),
    path(
        "staff/<uuid:staff_pk>/roles/<uuid:pk>",
        StaffRoleViewSet.as_view({"patch": "partial_update", "delete": "destroy"}),
        name="staff-roles-detail",
    ),
]
