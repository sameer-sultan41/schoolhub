"""Request handling for `/inventory/insights`. Advisory: nothing here writes."""

from __future__ import annotations

from typing import Any

from django.db.models import QuerySet
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.request import Request

from apps.inventory_assets.features import (
    MAINTENANCE_INSIGHT,
    REORDER_INSIGHT,
    detector_enabled,
)
from apps.inventory_assets.insights.filters import InsightFilterSet
from apps.inventory_assets.insights.maintenance import with_repair_figures
from apps.inventory_assets.insights.reorder import with_reorder_figures
from apps.inventory_assets.insights.serializers import (
    MaintenanceInsightSerializer,
    ReorderInsightSerializer,
)
from apps.inventory_assets.models import Asset, StockItem
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import ModuleDisabled
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


class InsightViewSet(TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    """A list of advice, behind the module's flag, the AI gateway's and the insight's own."""

    insight_flag: str

    permission_classes = STAFF_PERMISSIONS
    # No ordering or search: the order is part of the advice.
    filter_backends = [DjangoFilterBackend]
    filterset_class = InsightFilterSet
    pagination_class = PageNumberPagination
    required_feature = FEATURE
    required_permission = "inventory.insight.view"
    http_method_names = ["get", "head", "options"]

    def initial(self, request: Request, *args: Any, **kwargs: Any) -> None:
        super().initial(request, *args, **kwargs)
        if not detector_enabled(self.insight_flag, tenant_id=request.tenant.pk):
            raise ModuleDisabled("This insight is not enabled for your school.")

    def local_day(self) -> dict[str, Any]:
        """Today for the school, and the timezone its days are in."""
        tenant = self.request.tenant
        return {"today": tenant.local_date(), "timezone": tenant.timezone}


class ReorderInsightViewSet(InsightViewSet):
    queryset = StockItem.objects
    serializer_class = ReorderInsightSerializer
    insight_flag = REORDER_INSIGHT

    @extend_schema(
        summary="Stock items by when they run out, with a quantity to order",
        responses={200: ReorderInsightSerializer(many=True)},
    )
    def list(self, request: Request, *args: Any, **kwargs: Any):
        return super().list(request, *args, **kwargs)

    def filter_queryset(self, queryset: QuerySet[Any]) -> QuerySet[Any]:
        return with_reorder_figures(super().filter_queryset(queryset), **self.local_day())


class MaintenanceInsightViewSet(InsightViewSet):
    queryset = Asset.objects
    serializer_class = MaintenanceInsightSerializer
    insight_flag = MAINTENANCE_INSIGHT

    @extend_schema(
        summary="Assets repaired often, or for much of what they cost",
        responses={200: MaintenanceInsightSerializer(many=True)},
    )
    def list(self, request: Request, *args: Any, **kwargs: Any):
        return super().list(request, *args, **kwargs)

    def filter_queryset(self, queryset: QuerySet[Any]) -> QuerySet[Any]:
        return with_repair_figures(super().filter_queryset(queryset), **self.local_day())
