"""`/library-catalogue`: the read-only catalogue students and guardians search."""

from __future__ import annotations

from rest_framework import mixins, viewsets

from apps.library.catalogue.serializers import LibraryCatalogueSerializer
from apps.library.models import BookTitle
from apps.library.titles.filters import BookTitleFilterSet
from apps.library.views import CATALOGUE_VIEW, FEATURE, PORTAL_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


class LibraryCatalogueViewSet(
    TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    permission_classes = PORTAL_PERMISSIONS
    queryset = BookTitle.objects
    serializer_class = LibraryCatalogueSerializer
    filterset_class = BookTitleFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["title", "authors", "available_copies"]
    ordering = ["title", "id"]
    scope_campus_field = None  # one catalogue for the whole school; its copies have a campus
    required_feature = FEATURE
    required_permission = CATALOGUE_VIEW
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        # Not record-scoped: a title belongs to no person or campus, so an `own` role reads it too.
        return BookTitle.objects.alive().select_related("book_category", "cover_file")
