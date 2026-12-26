"""`RouteViewSet`: `/routes` (transport.md §5.3, §5.5, §16)."""

from __future__ import annotations

import datetime
from collections.abc import Sequence
from typing import TYPE_CHECKING

from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.response import Response

from apps.transport.assignments.riders import route_rider_counts
from apps.transport.models import Route
from apps.transport.route_stops.services import lock_route
from apps.transport.routes import services
from apps.transport.routes.allocation import (
    allocate_route,
    uncovered_reasons,
    without_driver_reasons,
)
from apps.transport.routes.filters import RouteFilterSet
from apps.transport.routes.serializers import AllocateRouteSerializer, RouteSerializer
from apps.transport.scope import (
    assert_row_in_reach,
    narrow_routes,
    reachable_drivers,
    reachable_vehicles,
)
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import assert_campus_in_reach

if TYPE_CHECKING:
    from rest_framework.request import Request

RELATED = ("vehicle", "driver__staff", "attendant__staff")


class RouteViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = Route.objects
    serializer_class = RouteSerializer
    filterset_class = RouteFilterSet
    search_fields = ["name", "code"]
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "code", "shift", "status", "created_at"]
    ordering = ["name", "id"]
    # A route with no campus is shared, so a campus-scoped reader still sees it.
    scope_campus_field = "campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = "transport.route.view"
    required_permission_map = {
        "create": "transport.route.create",
        "partial_update": "transport.route.update",
        "destroy": "transport.route.delete",
        "allocate": "transport.route.update",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        routes = narrow_routes(super().get_queryset(), self.request.user)
        return routes.select_related(*RELATED)

    def _uncovered(self, routes: Sequence[Route], today: datetime.date) -> dict:
        """Why each route cannot run, without a driver's leave or licence for a reader who may
        not open that driver's record."""
        drivers = {route.driver_id for route in routes if route.driver_id is not None}
        readable = set(
            reachable_drivers(self.request.user).filter(pk__in=drivers).values_list("pk", flat=True)
        )
        reasons = uncovered_reasons(routes, on=today)
        return {
            route.pk: reasons[route.pk]
            if route.driver_id in readable
            else without_driver_reasons(reasons[route.pk])
            for route in routes
        }

    def _bodies(self, routes: Sequence[Route]) -> Sequence[dict]:
        today = self.request.tenant.local_date()
        context = {
            **self.get_serializer_context(),
            "uncovered": self._uncovered(routes, today),
            "riders": route_rider_counts([route.pk for route in routes], from_date=today),
        }
        return RouteSerializer(routes, many=True, context=context).data

    def _body(self, route: Route) -> dict:
        """The row as the API shows it, read again with its vehicle and crew."""
        fresh = Route.objects.select_related(*RELATED).get(pk=route.pk)
        return self._bodies([fresh])[0]

    def _assert_row_in_reach(self, campus_id) -> None:
        assert_row_in_reach(self.request.user, self.required_permission_map[self.action], campus_id)

    def _locked(self, route: Route) -> Route:
        return lock_route(route.pk, self._assert_row_in_reach)

    def _assert_campus_in_reach(self, campus) -> None:
        key = self.required_permission_map[self.action]
        campus_id = campus.pk if campus else None
        assert_campus_in_reach(self.request.user, key, campus_id, field="campus_id")

    def list(self, request: Request, *args, **kwargs) -> Response:
        page = self.paginate_queryset(self.filter_queryset(self.get_queryset()))
        return self.get_paginated_response(self._bodies(page or []))

    def retrieve(self, request: Request, *args, **kwargs) -> Response:
        return Response({"data": self._bodies([self.get_object()])[0]})

    def create(self, request: Request, *args, **kwargs) -> Response:
        body = self.get_serializer(data=request.data)
        body.is_valid(raise_exception=True)
        self._assert_campus_in_reach(body.validated_data.get("campus"))
        route = services.create_route(
            data=body.validated_data, tenant_id=request.tenant.pk, actor_id=request.user.pk
        )
        after = self._body(route)
        record_audit(request, "create", route, after=after)
        return Response({"data": after}, status=201)

    def partial_update(self, request: Request, *args, **kwargs) -> Response:
        route = self._locked(self.get_object())
        body = self.get_serializer(route, data=request.data, partial=True)
        body.is_valid(raise_exception=True)
        # The campus it moves to; the lock checked the one it is on.
        if "campus" in body.validated_data:
            self._assert_campus_in_reach(body.validated_data["campus"])
        before = self._body(route)
        route = services.update_route(
            route=route, data=body.validated_data, actor_id=request.user.pk
        )
        after = self._body(route)
        record_audit(request, "update", route, before=before, after=after)
        return Response({"data": after})

    def perform_destroy(self, instance: Route) -> None:
        route = self._locked(instance)
        before = self._body(route)
        services.delete_route(route=route, actor_id=self.request.user.pk)
        record_audit(self.request, "delete", route, before=before)

    @extend_schema(
        summary="Set a route's vehicle, driver and attendant",
        request=AllocateRouteSerializer,
        responses={200: RouteSerializer},
    )
    def allocate(self, request: Request, pk=None) -> Response:
        route = self._locked(self.get_object())
        body = AllocateRouteSerializer(
            data=request.data, context={**self.get_serializer_context(), "route": route}
        )
        body.is_valid(raise_exception=True)
        before = self._body(route)
        route = allocate_route(
            route=route,
            changes=body.validated_data,
            actor_id=request.user.pk,
            vehicles=reachable_vehicles(request.user),
            drivers=reachable_drivers(request.user),
            today=request.tenant.local_date(),
        )
        after = self._body(route)
        record_audit(request, "allocate", route, before=before, after=after)
        return ActionResponse.ok(after, message="Route allocated.")
