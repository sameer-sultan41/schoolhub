"""Request handling for `/suppliers`."""

from __future__ import annotations

from contextlib import AbstractContextManager

from django.shortcuts import get_object_or_404
from rest_framework import viewsets

from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import Supplier
from apps.inventory_assets.suppliers.filters import SupplierFilterSet
from apps.inventory_assets.suppliers.serializers import SupplierSerializer
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


def _refuse_duplicate_name() -> AbstractContextManager[None]:
    return refuse_duplicate(
        "suppliers_name_unique", field="name", message="A supplier with this name already exists."
    )


class SupplierViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """The school's suppliers. One is deactivated through `status`, never deleted."""

    permission_classes = STAFF_PERMISSIONS
    queryset = Supplier.objects
    serializer_class = SupplierSerializer
    filterset_class = SupplierFilterSet
    search_fields = ["name", "contact_person", "phone", "email"]
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "status", "created_at"]
    ordering = ["name", "id"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "inventory.supplier.view"
    required_permission_map = {
        "create": "inventory.supplier.create",
        "update": "inventory.supplier.update",
        "partial_update": "inventory.supplier.update",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def perform_create(self, serializer):
        with _refuse_duplicate_name():
            super().perform_create(serializer)

    def perform_update(self, serializer):
        # The locked row: a save writes every field, so a stale one would undo another edit.
        serializer.instance = get_object_or_404(
            Supplier.objects.alive().select_for_update(no_key=True), pk=serializer.instance.pk
        )
        with _refuse_duplicate_name():
            super().perform_update(serializer)
