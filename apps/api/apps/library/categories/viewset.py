"""`/book-categories`."""

from __future__ import annotations

from rest_framework import viewsets

from apps.library.categories import services
from apps.library.categories.filters import BookCategoryFilterSet
from apps.library.categories.serializers import BookCategorySerializer
from apps.library.models import BookCategory
from apps.library.views import (
    CATALOGUE_CREATE,
    CATALOGUE_DELETE,
    CATALOGUE_UPDATE,
    CATALOGUE_VIEW,
    FEATURE,
    STAFF_PERMISSIONS,
)
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


class BookCategoryViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = BookCategory.objects
    serializer_class = BookCategorySerializer
    filterset_class = BookCategoryFilterSet
    search_fields = ["name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "created_at"]
    ordering = ["name", "id"]
    scope_campus_field = None  # one category list for the whole school
    required_feature = FEATURE
    required_permission = CATALOGUE_VIEW
    required_permission_map = {
        "create": CATALOGUE_CREATE,
        "update": CATALOGUE_UPDATE,
        "partial_update": CATALOGUE_UPDATE,
        "destroy": CATALOGUE_DELETE,
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def perform_destroy(self, instance: BookCategory) -> None:
        services.assert_category_unused(instance)
        super().perform_destroy(instance)
