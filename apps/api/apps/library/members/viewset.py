"""`/library-members`. No DELETE: a membership ends through the `closed` status."""

from __future__ import annotations

from rest_framework import mixins, viewsets

from apps.library.members.filters import LibraryMemberFilterSet
from apps.library.members.serializers import LibraryMemberSerializer
from apps.library.models import LibraryMember
from apps.library.views import (
    FEATURE,
    MEMBER_CREATE,
    MEMBER_UPDATE,
    MEMBER_VIEW,
    STAFF_PERMISSIONS,
)
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


class LibraryMemberViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = STAFF_PERMISSIONS
    queryset = LibraryMember.objects
    serializer_class = LibraryMemberSerializer
    filterset_class = LibraryMemberFilterSet
    search_fields = [
        "member_no",
        "student__first_name",
        "student__last_name",
        "user__first_name",
        "user__last_name",
    ]
    pagination_class = PageNumberPagination
    ordering_fields = ["member_no", "member_type", "status", "joined_on", "created_at"]
    ordering = ["member_no", "id"]
    scope_own_field = "user_id"
    scope_campus_field = "student__campus_id"
    scope_campus_allows_null = True  # a staff member has no student, so no campus
    required_feature = FEATURE
    required_permission = MEMBER_VIEW
    required_permission_map = {
        "create": MEMBER_CREATE,
        "update": MEMBER_UPDATE,
        "partial_update": MEMBER_UPDATE,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("student", "user")
