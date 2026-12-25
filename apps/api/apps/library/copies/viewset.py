"""`/book-copies`. No DELETE: a copy leaves the library through the `withdrawn` status."""

from __future__ import annotations

from rest_framework import mixins, viewsets
from rest_framework.exceptions import ValidationError

from apps.library.copies.filters import BookCopyFilterSet
from apps.library.copies.serializers import BookCopySerializer
from apps.library.models import BookCopy
from apps.library.scoping import may_reach_campus
from apps.library.views import (
    CATALOGUE_CREATE,
    CATALOGUE_UPDATE,
    CATALOGUE_VIEW,
    FEATURE,
    STAFF_PERMISSIONS,
)
from apps.school_organization.models import Campus
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


class BookCopyViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = STAFF_PERMISSIONS
    queryset = BookCopy.objects
    serializer_class = BookCopySerializer
    filterset_class = BookCopyFilterSet
    search_fields = ["accession_no", "barcode", "book_title__title"]
    pagination_class = PageNumberPagination
    ordering_fields = [
        "accession_no",
        "shelf_location",
        "condition",
        "status",
        "purchase_date",
        "created_at",
    ]
    ordering = ["accession_no"]
    scope_campus_field = "campus_id"
    scope_campus_allows_null = True  # a NULL campus is a copy every campus shares
    required_feature = FEATURE
    required_permission = CATALOGUE_VIEW
    required_permission_map = {
        "create": CATALOGUE_CREATE,
        "update": CATALOGUE_UPDATE,
        "partial_update": CATALOGUE_UPDATE,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("book_title", "campus")

    def perform_create(self, serializer) -> None:
        self._assert_may_place(serializer.validated_data.get("campus"), CATALOGUE_CREATE)
        super().perform_create(serializer)

    def perform_update(self, serializer) -> None:
        if "campus" in serializer.validated_data:
            self._assert_may_place(serializer.validated_data["campus"], CATALOGUE_UPDATE)
        super().perform_update(serializer)

    def _assert_may_place(self, campus: Campus | None, permission: str) -> None:
        campus_id = None if campus is None else campus.pk
        if not may_reach_campus(self.request.user, permission, campus_id):
            raise ValidationError({"campus_id": ["You cannot put a copy in this campus."]})
