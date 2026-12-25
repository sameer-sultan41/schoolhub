"""`RouteStopViewSet`: `/routes/{id}/route-stops` (transport.md §5.3, §16)."""

from __future__ import annotations

from collections.abc import Sequence
from functools import partial
from typing import TYPE_CHECKING

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.response import Response

from apps.transport.models import Route, RouteStop
from apps.transport.route_stops import services
from apps.transport.route_stops.serializers import ReorderStopsSerializer, RouteStopSerializer
from apps.transport.scope import assert_row_in_reach, reachable_routes
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit

if TYPE_CHECKING:
    from rest_framework.request import Request


class RouteStopViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = RouteStop.objects
    serializer_class = RouteStopSerializer
    # One route's stops are a short, whole list: the editor needs every one, in order.
    pagination_class = None
    filter_backends = ()
    ordering_fields = ["sequence"]
    ordering = ["sequence"]
    scope_campus_field = "route__campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = "transport.route.view"
    required_permission_map = {
        "create": "transport.route.update",
        "partial_update": "transport.route.update",
        "destroy": "transport.route.update",
        "reorder": "transport.route.update",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def _route(self) -> Route:
        """The route in the URL; locked and checked again when the action writes."""
        key = self.required_permission_map.get(self.action)
        routes = reachable_routes(self.request.user, *([key] if key else []))
        route = get_object_or_404(routes, pk=self.kwargs["route_pk"])
        if key is None:
            return route
        return services.lock_route(route.pk, partial(assert_row_in_reach, self.request.user, key))

    def get_queryset(self):
        return super().get_queryset().filter(route=self._route())

    def _body(self, stop: RouteStop) -> dict:
        warnings = services.stop_time_warnings(services.live_stops(stop.route_id))
        context = {**self.get_serializer_context(), "stop_warnings": warnings}
        return RouteStopSerializer(stop, context=context).data

    def _bodies(self, stops: Sequence[RouteStop]) -> Sequence[dict]:
        context = {
            **self.get_serializer_context(),
            "stop_warnings": services.stop_time_warnings(stops),
        }
        return RouteStopSerializer(stops, many=True, context=context).data

    @extend_schema(responses={200: RouteStopSerializer(many=True)})
    def list(self, request: Request, *args, **kwargs) -> Response:
        return Response({"data": self._bodies(services.live_stops(self._route().pk))})

    def retrieve(self, request: Request, *args, **kwargs) -> Response:
        return Response({"data": self._body(self.get_object())})

    def create(self, request: Request, *args, **kwargs) -> Response:
        route = self._route()
        body = self.get_serializer(data=request.data)
        body.is_valid(raise_exception=True)
        stop = services.add_stop(route=route, data=body.validated_data, actor_id=request.user.pk)
        after = self._body(stop)
        record_audit(request, "create", stop, after=after)
        return Response({"data": after}, status=201)

    def partial_update(self, request: Request, *args, **kwargs) -> Response:
        stop = self.get_object()
        body = self.get_serializer(stop, data=request.data, partial=True)
        body.is_valid(raise_exception=True)
        before = self._body(stop)
        stop = services.update_stop(stop=stop, data=body.validated_data, actor_id=request.user.pk)
        after = self._body(stop)
        record_audit(request, "update", stop, before=before, after=after)
        return Response({"data": after})

    def perform_destroy(self, instance: RouteStop) -> None:
        before = self._body(instance)
        services.delete_stop(stop=instance, actor_id=self.request.user.pk)
        record_audit(self.request, "delete", instance, before=before)

    @extend_schema(
        summary="Put a route's stops in a new order",
        request=ReorderStopsSerializer,
        responses={200: RouteStopSerializer(many=True)},
    )
    def reorder(self, request: Request, route_pk=None) -> Response:
        route = self._route()
        body = ReorderStopsSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        before = [str(stop.pk) for stop in services.live_stops(route.pk)]
        stops = services.reorder_stops(
            route=route, stop_ids=body.validated_data["stop_ids"], actor_id=request.user.pk
        )
        record_audit(
            request,
            "reorder_stops",
            route,
            before={"stop_ids": before},
            after={"stop_ids": [str(stop.pk) for stop in stops]},
        )
        return ActionResponse.ok(self._bodies(stops), message="Stops reordered.")
