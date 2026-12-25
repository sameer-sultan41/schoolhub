"""`/book-titles`."""

from __future__ import annotations

from rest_framework import viewsets

from apps.library.models import BookTitle
from apps.library.titles import services
from apps.library.titles.filters import BookTitleFilterSet
from apps.library.titles.serializers import BookTitleSerializer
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


class BookTitleViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = BookTitle.objects
    serializer_class = BookTitleSerializer
    filterset_class = BookTitleFilterSet  # its `search` replaces `search_fields`
    pagination_class = PageNumberPagination
    ordering_fields = [
        "title",
        "authors",
        "publication_year",
        "total_copies",
        "available_copies",
        "created_at",
    ]
    ordering = ["title", "id"]
    scope_campus_field = None  # one catalogue for the whole school; its copies have a campus
    required_feature = FEATURE
    required_permission = CATALOGUE_VIEW
    required_permission_map = {
        "create": CATALOGUE_CREATE,
        "update": CATALOGUE_UPDATE,
        "partial_update": CATALOGUE_UPDATE,
        "destroy": CATALOGUE_DELETE,
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("cover_file")

    def perform_destroy(self, instance: BookTitle) -> None:
        services.assert_title_has_no_copies(instance)
        super().perform_destroy(instance)
