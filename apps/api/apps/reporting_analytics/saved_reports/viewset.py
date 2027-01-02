"""`/saved-reports` (module doc §16).

A row is reached by owning it or by its sharing, never by a record scope or an admin role.
Using one always asks `core.reports.access` about the person using it.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.response import Response

from apps.reporting_analytics.audit import edited_report_state, report_state
from apps.reporting_analytics.catalog.engine import ROW_LIMIT, parse_stored_config, run_report
from apps.reporting_analytics.catalog.serializers import ReportOptionSerializer, ReportRunSerializer
from apps.reporting_analytics.models import SavedReport
from apps.reporting_analytics.people import role_names, staff_roles
from apps.reporting_analytics.permissions import (
    SAVED_CREATE,
    SAVED_DELETE,
    SAVED_UPDATE,
    SAVED_VIEW,
)
from apps.reporting_analytics.saved_reports import services
from apps.reporting_analytics.saved_reports.filters import SavedReportFilterSet
from apps.reporting_analytics.saved_reports.serializers import (
    SavedReportCopySerializer,
    SavedReportCreateSerializer,
    SavedReportSerializer,
    SavedReportUpdateSerializer,
)
from apps.reporting_analytics.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.names import user_names
from core.rbac.permissions import AnyOf, effective_permission_keys
from core.reports.access import RUN_KEY, runnable
from core.reports.options import Option

if TYPE_CHECKING:
    from collections.abc import Sequence

    from django.db.models import QuerySet
    from rest_framework.request import Request

NOT_OPEN_TO_YOU = OpenApiResponse(
    description="permission_denied or module_disabled: you may not run this report now."
)


class SavedReportViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = STAFF_PERMISSIONS
    queryset = SavedReport.objects
    serializer_class = SavedReportSerializer
    filterset_class = SavedReportFilterSet
    search_fields = ["name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "created_at"]
    ordering = ["name", "id"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = SAVED_VIEW
    required_permission_map = {
        "create": SAVED_CREATE,
        "partial_update": SAVED_UPDATE,
        "destroy": SAVED_DELETE,
        "copy": SAVED_CREATE,
        "run": RUN_KEY,
        "role_options": AnyOf(SAVED_CREATE, SAVED_UPDATE),
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self) -> QuerySet[SavedReport]:
        user = self.request.user
        if SAVED_VIEW not in effective_permission_keys(user):
            return SavedReport.objects.none()
        reports = services.visible_reports(user)
        if self.action in ("partial_update", "destroy"):
            return reports.filter(created_by=user.pk)
        if self.action == "list":
            keys = [definition.key for definition in runnable(user, self.request.tenant.pk)]
            return reports.filter(report_key__in=keys)
        return reports

    def _shown(self, reports: Sequence[SavedReport]) -> Sequence[dict[str, Any]]:
        context = {
            "user": self.request.user,
            "user_names": user_names(
                {report.created_by for report in reports if report.created_by}
            ),
            "role_names": role_names(
                {report.shared_role_id for report in reports if report.shared_role_id}
            ),
        }
        return list(SavedReportSerializer(reports, many=True, context=context).data)

    def _checked(self, serializer_class: type) -> dict[str, Any]:
        body = serializer_class(data=self.request.data)
        body.is_valid(raise_exception=True)
        data: dict[str, Any] = body.validated_data
        return data

    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own reports and those shared with you, when you can run them now."""
        page = self.paginate_queryset(self.filter_queryset(self.get_queryset()))
        return self.get_paginated_response(self._shown(page))

    @extend_schema(responses={200: SavedReportSerializer, 403: NOT_OPEN_TO_YOU})
    def retrieve(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        report = self.get_object()
        if report.created_by != request.user.pk:
            services.usable_definition(
                report.report_key, user=request.user, tenant=request.tenant, mode="view"
            )
        return ActionResponse.ok(self._shown([report])[0])

    @extend_schema(
        request=SavedReportCreateSerializer,
        responses={201: SavedReportSerializer, 403: NOT_OPEN_TO_YOU},
    )
    def create(self, request: Request) -> Response:
        """Save a report you can run. A wrong filter is a 422 that names it."""
        data = self._checked(SavedReportCreateSerializer)
        report = services.create_report(user=request.user, tenant=request.tenant, **data)
        record_audit(request, "create", report, after=report_state(report))
        return ActionResponse.ok(self._shown([report])[0], status=201)

    @extend_schema(
        request=SavedReportUpdateSerializer,
        responses={200: SavedReportSerializer, 403: NOT_OPEN_TO_YOU},
    )
    def partial_update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own only. Sharing needs you to be able to run the report now."""
        report = self.get_object()
        changes = self._checked(SavedReportUpdateSerializer)
        change = services.update_report(report, changes, user=request.user, tenant=request.tenant)
        record_audit(
            request,
            "update",
            change.after,
            before=report_state(change.before),
            after=edited_report_state(change),
        )
        return ActionResponse.ok(self._shown([change.after])[0])

    @extend_schema(
        responses={204: None, 409: OpenApiResponse(description="conflict: a schedule sends it.")}
    )
    def destroy(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        deleted = services.delete_report(self.get_object(), user=request.user)
        record_audit(request, "delete", deleted, before=report_state(deleted))
        return Response(status=204)

    @extend_schema(
        summary="Copy a saved report into your own",
        request=SavedReportCopySerializer,
        responses={201: SavedReportSerializer, 403: NOT_OPEN_TO_YOU},
    )
    def copy(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """The copy is private. A filter you cannot reach is a 422 that names it."""
        name = self._checked(SavedReportCopySerializer).get("name")
        source = self.get_object()
        report = services.copy_report(source, name=name, user=request.user, tenant=request.tenant)
        record_audit(
            request, "create", report, after=report_state(report) | {"copied_from": source.pk}
        )
        return ActionResponse.ok(self._shown([report])[0], status=201)

    @extend_schema(
        summary="Run a saved report",
        request=None,
        responses={200: ReportRunSerializer, 403: NOT_OPEN_TO_YOU},
    )
    def run(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """Your own rows, whoever saved it, for the dates its period has today."""
        report = self.get_object()
        definition = services.usable_definition(
            report.report_key, user=request.user, tenant=request.tenant, mode="view"
        )
        run = run_report(
            definition=definition,
            user=request.user,
            tenant=request.tenant,
            config=parse_stored_config(definition, report.config, user=request.user, mode="view"),
            on=request.tenant.local_date(),
            mode="view",
            limit=ROW_LIMIT,
        )
        return Response(ReportRunSerializer(run).data)

    @extend_schema(
        summary="List the roles a report can be shared with",
        responses=ReportOptionSerializer(many=True),
    )
    def role_options(self, request: Request) -> Response:
        """The default roles and your school's own, without students and guardians."""
        roles = staff_roles(request.tenant.pk).order_by("name", "id")
        options = [Option(id=str(role.pk), label=role.name) for role in roles]
        return Response(ReportOptionSerializer(options, many=True).data)
