"""`VehicleViewSet`: `/vehicles` (transport.md §5.1, §16)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.http import Http404
from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.transport.models import Vehicle
from apps.transport.vehicles import services
from apps.transport.vehicles.filters import VehicleFilterSet
from apps.transport.vehicles.serializers import VehicleSerializer
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.serializers import AttachmentDownloadSerializer
from core.rbac.permissions import assert_campus_in_reach

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response


OUT_OF_REACH = "Only a role covering every campus can change a vehicle shared by all campuses."


class VehicleViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = Vehicle.objects
    serializer_class = VehicleSerializer
    filterset_class = VehicleFilterSet
    search_fields = ["registration_no", "make_model"]
    pagination_class = PageNumberPagination
    ordering_fields = [
        "registration_no",
        "capacity",
        "insurance_expiry",
        "fitness_expiry",
        "status",
        "created_at",
    ]
    ordering = ["registration_no", "id"]
    # A vehicle with no campus is shared, so a campus-scoped reader still sees it.
    scope_campus_field = "campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = "transport.vehicle.view"
    required_permission_map = {
        "create": "transport.vehicle.create",
        "partial_update": "transport.vehicle.update",
        "retire": "transport.vehicle.delete",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def _assert_campus_in_reach(self, campus_id) -> None:
        key = self.required_permission_map[self.action]
        assert_campus_in_reach(self.request.user, key, campus_id, field="campus_id")

    def _assert_row_in_reach(self, campus_id) -> None:
        """The vehicle's current campus: 403 on a shared vehicle, 404 on one that has just moved
        to a campus the caller cannot reach."""
        try:
            self._assert_campus_in_reach(campus_id)
        except ValidationError as exc:
            if campus_id is not None:
                raise Http404("No such vehicle.") from exc
            raise PermissionDenied(OUT_OF_REACH) from exc

    def perform_create(self, serializer) -> None:
        campus = serializer.validated_data.get("campus")
        self._assert_campus_in_reach(campus.pk if campus else None)
        vehicle = services.create_vehicle(
            data=serializer.validated_data,
            tenant_id=self.request.tenant.pk,
            actor_id=self.request.user.pk,
        )
        serializer.instance = vehicle
        record_audit(self.request, "create", vehicle, after=serializer.data)

    def perform_update(self, serializer) -> None:
        # The campus it moves to; the service checks the one it is on.
        if "campus" in serializer.validated_data:
            campus = serializer.validated_data["campus"]
            self._assert_campus_in_reach(campus.pk if campus else None)
        locked = services.lock_vehicle(serializer.instance, self._assert_row_in_reach)
        before = self.get_serializer(locked).data
        vehicle = services.update_vehicle(
            vehicle=locked,
            data=serializer.validated_data,
            actor_id=self.request.user.pk,
            assert_reach=self._assert_row_in_reach,
        )
        serializer.instance = vehicle
        record_audit(self.request, "update", vehicle, before=before, after=serializer.data)

    @extend_schema(summary="Retire a vehicle", request=None, responses={200: VehicleSerializer})
    def retire(self, request: Request, pk=None) -> Response:
        vehicle = services.lock_vehicle(self.get_object(), self._assert_row_in_reach)
        before = self.get_serializer(vehicle).data
        retired = services.retire_vehicle(
            vehicle=vehicle, actor_id=request.user.pk, assert_reach=self._assert_row_in_reach
        )
        after = self.get_serializer(retired).data
        record_audit(request, "retire", retired, before=before, after=after)
        return ActionResponse.ok(after, message="Vehicle retired.")

    @extend_schema(
        summary="A signed download URL for a vehicle's registration document",
        responses={200: AttachmentDownloadSerializer},
    )
    def download_registration(self, request: Request, pk=None) -> Response:
        url = services.document_download_url(self.get_object(), "registration_file")
        return ActionResponse.ok({"download_url": url})

    @extend_schema(
        summary="A signed download URL for a vehicle's insurance document",
        responses={200: AttachmentDownloadSerializer},
    )
    def download_insurance(self, request: Request, pk=None) -> Response:
        url = services.document_download_url(self.get_object(), "insurance_file")
        return ActionResponse.ok({"download_url": url})
