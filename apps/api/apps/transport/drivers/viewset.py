"""`DriverViewSet`: `/drivers` (transport.md §5.2, §16)."""

from __future__ import annotations

from django.http import Http404
from rest_framework import viewsets
from rest_framework.exceptions import ValidationError

from apps.transport.drivers import services
from apps.transport.drivers.filters import DriverFilterSet
from apps.transport.drivers.serializers import DriverSerializer
from apps.transport.models import Driver
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import assert_campus_in_reach


class DriverViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = Driver.objects
    serializer_class = DriverSerializer
    filterset_class = DriverFilterSet
    search_fields = [
        "staff__first_name",
        "staff__last_name",
        "staff__employee_number",
        "license_no",
    ]
    pagination_class = PageNumberPagination
    ordering_fields = ["license_expiry", "status", "transport_role", "created_at"]
    ordering = ["created_at", "id"]
    # A driver belongs to the campus of the staff record; staff always have one.
    scope_campus_field = "staff__campus_id"
    required_feature = FEATURE
    required_permission = "transport.driver.view"
    required_permission_map = {
        "create": "transport.driver.create",
        "partial_update": "transport.driver.update",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("staff")

    def _assert_row_in_reach(self, campus_id) -> None:
        """404 for a driver whose staff record has just moved to a campus out of reach."""
        key = self.required_permission_map[self.action]
        try:
            assert_campus_in_reach(self.request.user, key, campus_id, field="campus_id")
        except ValidationError as exc:
            raise Http404("No such driver.") from exc

    def perform_create(self, serializer) -> None:
        assert_campus_in_reach(
            self.request.user,
            self.required_permission_map["create"],
            serializer.validated_data["staff"].campus_id,
            field="staff_id",
        )
        driver = services.create_driver(
            data=serializer.validated_data,
            tenant_id=self.request.tenant.pk,
            actor_id=self.request.user.pk,
            today=self.request.tenant.local_date(),
        )
        serializer.instance = driver
        record_audit(self.request, "create", driver, after=serializer.data)

    def perform_update(self, serializer) -> None:
        locked = services.lock_driver(serializer.instance, self._assert_row_in_reach)
        before = self.get_serializer(locked).data
        driver = services.update_driver(
            driver=locked,
            data=serializer.validated_data,
            actor_id=self.request.user.pk,
            today=self.request.tenant.local_date(),
            assert_reach=self._assert_row_in_reach,
        )
        serializer.instance = driver
        record_audit(self.request, "update", driver, before=before, after=serializer.data)
