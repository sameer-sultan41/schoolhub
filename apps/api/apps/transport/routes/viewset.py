"""`RouteViewSet`: `/routes` (transport.md §5.3, §5.5, §16)."""

from __future__ import annotations

import datetime
from collections.abc import Sequence
from typing import TYPE_CHECKING

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.transport.assignments.riders import route_rider_counts
from apps.transport.models import Route, TripShift
from apps.transport.route_stops.services import lock_route
from apps.transport.routes import services
from apps.transport.routes.allocation import (
    allocate_route,
    route_warnings,
    uncovered_reasons,
    without_driver_reasons,
)
from apps.transport.routes.delays import DelayReason, report_delay
from apps.transport.routes.filters import RouteFilterSet
from apps.transport.routes.manifest import manifest_rows, render_manifest
from apps.transport.routes.serializers import (
    AllocateRouteSerializer,
    DelayReportedSerializer,
    ManifestQuerySerializer,
    ManifestSerializer,
    ReportDelaySerializer,
    RouteSerializer,
)
from apps.transport.scope import (
    TRIP_ALERT_CREATE,
    assert_row_in_reach,
    manages_route,
    narrow_routes,
    reachable_drivers,
    reachable_vehicles,
)
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.idempotency.services import (
    IDEMPOTENCY_HEADER,
    replay_or_execute,
    require_idempotency_key,
)
from core.rbac.permissions import assert_campus_in_reach

if TYPE_CHECKING:
    from rest_framework.request import Request

RELATED = ("vehicle", "driver__staff", "attendant__staff")
CREW_TODAY_ONLY = "A driver or attendant can only open today's riders."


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
        "report_delay": TRIP_ALERT_CREATE,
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
            "route_warnings": route_warnings(routes, on=today),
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

    @extend_schema(
        summary="Tell today's riders that a route is running late",
        parameters=[
            OpenApiParameter(
                IDEMPOTENCY_HEADER, OpenApiTypes.STR, OpenApiParameter.HEADER, required=True
            )
        ],
        request=ReportDelaySerializer,
        responses={200: DelayReportedSerializer},
    )
    def report_delay(self, request: Request, pk=None) -> Response:
        route = self.get_object()
        key = require_idempotency_key(request)
        body = ReportDelaySerializer(data=request.data)
        body.is_valid(raise_exception=True)
        delay = body.validated_data

        def execute() -> Response:
            riders = report_delay(
                route=route,
                shift=TripShift(delay["shift"]),
                minutes=delay["minutes"],
                reason=DelayReason(delay["reason"]),
                key=key,
            )
            record_audit(request, "report_delay", route, after={**delay, "riders": riders})
            return ActionResponse.ok({"riders": riders}, message="Delay reported.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=key,
            endpoint=f"routes:report-delay:{route.pk}",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Who rides one run of a route on a day",
        parameters=[ManifestQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=ManifestSerializer,
                description="The riders in stop order. With `format=pdf`, a PDF to print.",
            )
        },
    )
    def manifest(self, request: Request, pk=None) -> Response | HttpResponse:
        route = self.get_object()
        query = ManifestQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        shift = TripShift(query.validated_data["shift"])
        today = request.tenant.local_date()
        on = query.validated_data.get("date") or today
        if on != today and not manages_route(request.user, route):
            raise ValidationError({"date": CREW_TODAY_ONLY})
        rows = manifest_rows(route=route, shift=shift, on=on)
        if query.validated_data["format"] == "pdf":
            page = render_manifest(
                rows, route=route, shift=shift, on=on, school_name=request.tenant.name
            )
            response = HttpResponse(page, content_type="application/pdf")
            response["Content-Disposition"] = f'inline; filename="manifest-{on}-{shift.value}.pdf"'
            return response
        body = {
            "route_id": route.pk,
            "route_name": route.name,
            "date": on,
            "shift": shift.value,
            "riders": rows,
        }
        return Response({"data": ManifestSerializer(body).data})
