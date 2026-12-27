"""The home page's figures (module doc §16).

The list and each value are separate routes, so one slow or failing figure leaves the others.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.http import Http404
from drf_spectacular.utils import extend_schema
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.reporting_analytics.dashboards.layout import in_role_order
from apps.reporting_analytics.dashboards.serializers import TileReadingSerializer, TileSerializer
from apps.reporting_analytics.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import TenantScopedViewSetMixin
from core.reports.access import DASHBOARD_KEY, assert_can_see_tile, visible_tiles
from core.reports.tiles import TileContext, tiles

if TYPE_CHECKING:
    from rest_framework.request import Request


class HomeDashboardView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = DASHBOARD_KEY


class HomeTileListView(HomeDashboardView):
    @extend_schema(
        operation_id="dashboards_home_list",
        summary="List your home-page tiles",
        responses=TileSerializer(many=True),
    )
    def get(self, request: Request) -> Response:
        """Every tile whose modules are on and whose source key you hold, in your role's order."""
        visible = visible_tiles(request.user, request.tenant.pk)
        return Response(TileSerializer(in_role_order(visible, request.user), many=True).data)


class HomeTileValueView(HomeDashboardView):
    @extend_schema(
        operation_id="dashboards_home_tile_retrieve",
        summary="Read one home-page tile's figures",
        responses=TileReadingSerializer,
    )
    def get(self, request: Request, key: str) -> Response:
        """The figures now, over the records your own access reaches."""
        try:
            tile = tiles.get(key)
        except LookupError:
            raise Http404 from None
        assert_can_see_tile(user=request.user, tenant_id=request.tenant.pk, tile=tile)
        context = TileContext(user=request.user, tenant=request.tenant, view_key=tile.view_key)
        values = tile.value(context)
        reading = {
            "key": tile.key,
            "as_of": context.today,
            "figures": [
                {"key": figure.key, "kind": figure.kind, "value": values[figure.key]}
                for figure in tile.figures
            ],
        }
        return Response(TileReadingSerializer(reading).data)
