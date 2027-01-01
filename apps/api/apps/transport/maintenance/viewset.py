"""`VehicleMaintenanceViewSet`: `/vehicle-maintenance` (transport.md §5.6, §16)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import viewsets
from rest_framework.views import APIView

from apps.transport.maintenance import services
from apps.transport.maintenance.filters import VehicleMaintenanceFilterSet
from apps.transport.maintenance.serializers import (
    CompleteMaintenanceSerializer,
    CorrectOdometerSerializer,
    StartMaintenanceSerializer,
    VehicleMaintenanceSerializer,
)
from apps.transport.models import VehicleMaintenance
from apps.transport.scope import MAINTENANCE_UPDATE, MAINTENANCE_VIEW, assert_row_in_reach
from apps.transport.settings.serializers import (
    TransportExpenseCategoryListSerializer,
    TransportExpenseCategorySerializer,
)
from apps.transport.settings.viewset import expense_categories_response
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.idempotency.services import (
    IDEMPOTENCY_HEADER,
    replay_or_execute,
    require_idempotency_key,
)

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

COMPLETED = "Maintenance completed."
COMPLETED_AND_SENT = "Maintenance completed. Its cost is waiting for finance to approve it."
COMPLETED_NOT_SENT = "Maintenance completed. Its cost was not sent, because finance is off."


class VehicleMaintenanceViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = VehicleMaintenance.objects
    serializer_class = VehicleMaintenanceSerializer
    filterset_class = VehicleMaintenanceFilterSet
    search_fields = ["vehicle__registration_no", "description"]
    pagination_class = PageNumberPagination
    ordering_fields = [
        "scheduled_on",
        "performed_on",
        "next_due_on",
        "cost",
        "status",
        "created_at",
    ]
    ordering = ["-created_at", "id"]
    # A vehicle with no campus is shared, so a campus-scoped reader sees its jobs too.
    scope_campus_field = "vehicle__campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = MAINTENANCE_VIEW
    required_permission_map = {
        "create": "transport.maintenance.create",
        "partial_update": MAINTENANCE_UPDATE,
        "start": MAINTENANCE_UPDATE,
        "complete": MAINTENANCE_UPDATE,
        "cancel": MAINTENANCE_UPDATE,
        "correct_odometer": MAINTENANCE_UPDATE,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("vehicle", "supplier")

    def _assert_row_in_reach(self, campus_id) -> None:
        assert_row_in_reach(self.request.user, self.required_permission_map[self.action], campus_id)

    def _locked(self, job: VehicleMaintenance) -> VehicleMaintenance:
        """The job once nobody else can change it, so the audit's `before` is what it replaces.

        Read again, because the row or the caller's reach to it may have changed.
        """
        services.lock_vehicle(job.vehicle_id, self._assert_row_in_reach)
        return self.get_object()

    def perform_create(self, serializer) -> None:
        job = services.create_maintenance(
            data=serializer.validated_data,
            tenant_id=self.request.tenant.pk,
            actor_id=self.request.user.pk,
            assert_reach=self._assert_row_in_reach,
        )
        serializer.instance = job
        record_audit(self.request, "create", job, after=serializer.data)

    def perform_update(self, serializer) -> None:
        current = self._locked(serializer.instance)
        before = self.get_serializer(current).data
        job = services.update_maintenance(
            job=current,
            data=serializer.validated_data,
            actor_id=self.request.user.pk,
            assert_reach=self._assert_row_in_reach,
        )
        serializer.instance = job
        record_audit(self.request, "update", job, before=before, after=serializer.data)

    def _changed(self, before: dict, job: VehicleMaintenance, message: str) -> Response:
        after = self.get_serializer(job).data
        record_audit(self.request, self.action, job, before=before, after=after)
        return ActionResponse.ok(after, message=message)

    @extend_schema(
        summary="Take the vehicle off the road and start the work",
        request=StartMaintenanceSerializer,
        responses={200: VehicleMaintenanceSerializer},
    )
    def start(self, request: Request, pk=None) -> Response:
        job = self.get_object()
        body = StartMaintenanceSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        job = self._locked(job)
        before = self.get_serializer(job).data
        started = services.start_maintenance(
            job=job,
            down_from=body.validated_data.get("down_from"),
            actor_id=request.user.pk,
            today=request.tenant.local_date(),
            assert_reach=self._assert_row_in_reach,
        )
        return self._changed(before, started, "Maintenance started.")

    @extend_schema(
        summary="Record the work done and send its cost to finance",
        parameters=[
            OpenApiParameter(
                IDEMPOTENCY_HEADER, OpenApiTypes.STR, OpenApiParameter.HEADER, required=True
            )
        ],
        request=CompleteMaintenanceSerializer,
        responses={200: VehicleMaintenanceSerializer},
    )
    def complete(self, request: Request, pk=None) -> Response:
        job = self.get_object()
        key = require_idempotency_key(request)
        body = CompleteMaintenanceSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        def execute() -> Response:
            current = self._locked(job)
            before = self.get_serializer(current).data
            completed = services.complete_maintenance(
                job=current,
                data=body.validated_data,
                actor_id=request.user.pk,
                today=request.tenant.local_date(),
                assert_reach=self._assert_row_in_reach,
            )
            message = COMPLETED
            if completed.cost:
                message = COMPLETED_AND_SENT if completed.expense_id else COMPLETED_NOT_SENT
            return self._changed(before, completed, message)

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=key,
            endpoint=f"vehicle-maintenance:complete:{job.pk}",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Call maintenance off", request=None, responses={200: VehicleMaintenanceSerializer}
    )
    def cancel(self, request: Request, pk=None) -> Response:
        job = self._locked(self.get_object())
        before = self.get_serializer(job).data
        canceled = services.cancel_maintenance(
            job=job,
            actor_id=request.user.pk,
            today=request.tenant.local_date(),
            assert_reach=self._assert_row_in_reach,
        )
        return self._changed(before, canceled, "Maintenance canceled.")

    @extend_schema(
        summary="Correct the odometer reading of completed work",
        request=CorrectOdometerSerializer,
        responses={200: VehicleMaintenanceSerializer},
    )
    def correct_odometer(self, request: Request, pk=None) -> Response:
        job = self.get_object()
        body = CorrectOdometerSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        job = self._locked(job)
        before = self.get_serializer(job).data
        corrected = services.correct_odometer(
            job=job,
            odometer_km=body.validated_data["odometer_km"],
            actor_id=request.user.pk,
            assert_reach=self._assert_row_in_reach,
        )
        return self._changed(before, corrected, "Odometer reading corrected.")


class MaintenanceExpenseCategoriesView(TenantScopedViewSetMixin, APIView):
    """The completion form's options: a transport manager cannot read `/expense-categories`."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = MAINTENANCE_VIEW
    serializer_class = TransportExpenseCategorySerializer

    @extend_schema(
        summary="List the expense categories a maintenance cost can be filed under",
        responses={200: TransportExpenseCategoryListSerializer},
    )
    def get(self, request: Request) -> Response:
        return expense_categories_response(request)
