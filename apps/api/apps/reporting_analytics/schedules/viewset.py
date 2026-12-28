"""`/report-schedules` (module doc §16).

People reach their own schedules. `reports.report-schedule.oversee` also opens everyone's, to
read and to pause, and to delete once their owner can no longer use them.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from uuid import UUID

from django.db.models import Prefetch, Q
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from apps.reporting_analytics.audit import Change, edited_schedule_state, schedule_state
from apps.reporting_analytics.models import ReportDelivery, ReportSchedule, ReportScheduleRun
from apps.reporting_analytics.people import role_names
from apps.reporting_analytics.permissions import (
    SCHEDULE_CREATE,
    SCHEDULE_DELETE,
    SCHEDULE_OVERSEE,
    SCHEDULE_UPDATE,
    SCHEDULE_VIEW,
)
from apps.reporting_analytics.schedules import services
from apps.reporting_analytics.schedules.filters import ReportScheduleFilterSet
from apps.reporting_analytics.schedules.recipients import recipient_options, sendable_by_owner
from apps.reporting_analytics.schedules.serializers import (
    RecipientSearchSerializer,
    ReportScheduleCreateSerializer,
    ReportScheduleRunSerializer,
    ReportScheduleSerializer,
    ReportScheduleUpdateSerializer,
    ScheduleRecipientOptionsSerializer,
)
from apps.reporting_analytics.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.names import user_names
from core.rbac.permissions import AnyOf, effective_permission_keys, own_or_wider_scope

if TYPE_CHECKING:
    from collections.abc import Sequence

    from django.db.models import QuerySet
    from rest_framework.request import Request

LIMIT_OR_STATE = OpenApiResponse(
    description=(
        "schedule_limit_reached: the school has its most active schedules. "
        "conflict: the schedule is not in the state this needs."
    )
)


class ReportScheduleViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = STAFF_PERMISSIONS
    queryset = ReportSchedule.objects
    serializer_class = ReportScheduleSerializer
    filterset_class = ReportScheduleFilterSet
    search_fields = ["saved_report__name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at"]
    ordering = ["-created_at", "id"]
    scope_campus_field = None  # a schedule belongs to a person, not to a campus
    required_feature = FEATURE
    required_permission = SCHEDULE_VIEW
    required_permission_map = {
        "create": SCHEDULE_CREATE,
        "partial_update": SCHEDULE_UPDATE,
        "destroy": AnyOf(SCHEDULE_DELETE, SCHEDULE_OVERSEE),
        "pause": AnyOf(SCHEDULE_UPDATE, SCHEDULE_OVERSEE),
        "resume": SCHEDULE_UPDATE,
        "recipient_options": AnyOf(SCHEDULE_CREATE, SCHEDULE_UPDATE),
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self) -> QuerySet[ReportSchedule]:
        user = self.request.user
        if SCHEDULE_VIEW not in effective_permission_keys(user):
            return ReportSchedule.objects.none()
        rows = ReportSchedule.objects.alive().select_related("saved_report")
        own = Q(created_by=user.pk)
        if self.action in ("partial_update", "resume"):
            return rows.filter(own)
        return own_or_wider_scope(
            rows, user, own=own, wider=SCHEDULE_OVERSEE, **self.scope_kwargs()
        )

    def _shown(self, schedules: Sequence[ReportSchedule]) -> Sequence[dict[str, Any]]:
        people = {schedule.created_by for schedule in schedules if schedule.created_by}
        roles: set[UUID] = set()
        for schedule in schedules:
            people.update(map(UUID, schedule.recipients["user_ids"]))
            roles.update(map(UUID, schedule.recipients["role_ids"]))
        context = {
            "user": self.request.user,
            "user_names": user_names(people),
            "role_names": role_names(roles),
            "sendable": sendable_by_owner(schedules, tenant_id=self.request.tenant.pk),
        }
        return list(ReportScheduleSerializer(schedules, many=True, context=context).data)

    def _checked(self, serializer_class: type) -> dict[str, Any]:
        body = serializer_class(data=self.request.data)
        body.is_valid(raise_exception=True)
        data: dict[str, Any] = body.validated_data
        return data

    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own schedules, or the whole school's with `reports.report-schedule.oversee`."""
        page = self.paginate_queryset(self.filter_queryset(self.get_queryset()))
        return self.get_paginated_response(self._shown(page))

    def retrieve(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        return ActionResponse.ok(self._shown([self.get_object()])[0])

    @extend_schema(
        request=ReportScheduleCreateSerializer,
        responses={201: ReportScheduleSerializer, 409: LIMIT_OR_STATE},
    )
    def create(self, request: Request) -> Response:
        """Schedule one of your own saved reports, which you may export now."""
        data = self._checked(ReportScheduleCreateSerializer)
        schedule = services.create_schedule(user=request.user, tenant=request.tenant, **data)
        record_audit(request, "create", schedule, after=schedule_state(schedule))
        return ActionResponse.ok(self._shown([schedule])[0], status=201)

    @extend_schema(
        request=ReportScheduleUpdateSerializer, responses={200: ReportScheduleSerializer}
    )
    def partial_update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own only. A new time after today's delivery starts the next day."""
        schedule = self.get_object()
        changes = self._checked(ReportScheduleUpdateSerializer)
        change = services.update_schedule(
            schedule, changes, user=request.user, tenant=request.tenant
        )
        return self._changed("update", change)

    @extend_schema(
        responses={
            204: None,
            409: OpenApiResponse(description="conflict: its owner can still use the schedule."),
        }
    )
    def destroy(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own, or with `reports.report-schedule.oversee` one its owner cannot use any more."""
        schedule = self.get_object()
        is_own = schedule.created_by == request.user.pk
        if is_own and SCHEDULE_DELETE not in effective_permission_keys(request.user):
            raise PermissionDenied()
        deleted = services.delete_schedule(schedule, user=request.user)
        record_audit(request, "delete", deleted, before=schedule_state(deleted))
        return Response(status=204)

    @extend_schema(
        summary="Pause a report schedule",
        request=None,
        responses={200: ReportScheduleSerializer, 409: LIMIT_OR_STATE},
    )
    def pause(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own, or anyone's with `reports.report-schedule.oversee`."""
        change = services.pause_schedule(self.get_object(), user=request.user)
        return self._changed("pause", change)

    @extend_schema(
        summary="Resume a paused report schedule",
        request=None,
        responses={200: ReportScheduleSerializer, 409: LIMIT_OR_STATE},
    )
    def resume(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own only, when you may still export the report. It runs at its next time."""
        change = services.resume_schedule(
            self.get_object(), user=request.user, tenant=request.tenant
        )
        return self._changed("resume", change)

    def _changed(self, action: str, change: Change[ReportSchedule]) -> Response:
        record_audit(
            self.request,
            action,
            change.after,
            before=schedule_state(change.before),
            after=edited_schedule_state(change),
        )
        return ActionResponse.ok(self._shown([change.after])[0])

    @extend_schema(
        summary="List a schedule's past runs", responses=ReportScheduleRunSerializer(many=True)
    )
    def runs(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Newest first, each with what happened for every recipient."""
        deliveries = ReportDelivery.objects.alive().order_by("created_at", "id")
        runs = (
            ReportScheduleRun.objects.alive()
            .filter(schedule=self.get_object())
            .prefetch_related(Prefetch("deliveries", queryset=deliveries))
            .order_by("-scheduled_for", "id")
        )
        page = self.paginate_queryset(runs)
        people = {delivery.user_id for run in page for delivery in run.deliveries.all()}
        context = {"user_names": user_names(people)}
        shown = ReportScheduleRunSerializer(page, many=True, context=context)
        return self.get_paginated_response(shown.data)

    @extend_schema(
        summary="List the people and roles a schedule can send to",
        parameters=[RecipientSearchSerializer],
        responses=ScheduleRecipientOptionsSerializer,
    )
    def recipient_options(self, request: Request) -> Response:
        """Active staff and staff roles, at most 50 of each; a search narrows them."""
        query = RecipientSearchSerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        found = recipient_options(
            tenant_id=request.tenant.pk, search=query.validated_data["search"]
        )
        return Response(ScheduleRecipientOptionsSerializer(found).data)
