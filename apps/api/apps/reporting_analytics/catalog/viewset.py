"""The report catalog: list, read, filter choices and run (module doc §16).

`reports.report.run` opens these routes; `core.reports.access` then checks the report's own
modules and source keys, so a person sees and runs only what their module screens would show.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.http import Http404
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.reporting_analytics.catalog.engine import ROW_LIMIT, parse_config, run_report
from apps.reporting_analytics.catalog.serializers import (
    FilterOptionsQuerySerializer,
    ReportConfigSerializer,
    ReportDefinitionSerializer,
    ReportOptionSerializer,
    ReportRunSerializer,
)
from apps.reporting_analytics.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.viewsets import TenantScopedViewSetMixin
from core.rbac.permissions import effective_permission_keys
from core.reports import options
from core.reports.access import RUN_KEY, assert_can_run, runnable
from core.reports.registry import registry

if TYPE_CHECKING:
    from rest_framework.request import Request

    from core.reports.types import Mode, ReportDefinition

#: The most choices one filter-options answer holds; a search narrows the rest.
OPTION_LIMIT = 50


class ReportCatalogView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = RUN_KEY
    parser_classes = [JSONParser]

    def report_for(self, request: Request, key: str, mode: Mode = "view") -> ReportDefinition:
        """404 for a key no module registered; 403 for a report this person may not use so."""
        try:
            definition = registry.get(key)
        except LookupError:
            raise Http404 from None
        assert_can_run(
            user=request.user, tenant_id=request.tenant.pk, definition=definition, mode=mode
        )
        return definition


class ReportListView(ReportCatalogView):
    @extend_schema(
        operation_id="reports_catalog_list",
        summary="List the reports you can run",
        responses=ReportDefinitionSerializer(many=True),
    )
    def get(self, request: Request) -> Response:
        """Every report whose modules are on and whose source keys the caller holds."""
        definitions = runnable(request.user, request.tenant.pk)
        context = {"held_keys": effective_permission_keys(request.user)}
        return Response(ReportDefinitionSerializer(definitions, many=True, context=context).data)


class ReportDetailView(ReportCatalogView):
    @extend_schema(
        operation_id="reports_catalog_retrieve",
        summary="Read one report's definition",
        responses=ReportDefinitionSerializer,
    )
    def get(self, request: Request, key: str) -> Response:
        """The report's filters, columns, formats and periods."""
        definition = self.report_for(request, key)
        context = {"held_keys": effective_permission_keys(request.user)}
        return Response(ReportDefinitionSerializer(definition, context=context).data)


class ReportFilterOptionsView(ReportCatalogView):
    @extend_schema(
        operation_id="reports_catalog_filter_options",
        summary="List the choices of a report's reference filter",
        parameters=[FilterOptionsQuerySerializer],
        responses=ReportOptionSerializer(many=True),
    )
    def get(self, request: Request, key: str) -> Response:
        """The first choices the caller reaches under the report's view key, by search or by id."""
        definition = self.report_for(request, key)
        query = FilterOptionsQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        name = query.validated_data["filter"]
        provider = next((spec.options for spec in definition.filters if spec.name == name), None)
        if provider is None:
            raise DomainRuleViolation({"filter": "This report has no such list of choices."})
        if "id" in query.validated_data:
            if "search" in request.query_params:
                raise DomainRuleViolation({"id": "Send an id or a search, not both."})
            option = options.resolve(
                provider,
                user=request.user,
                permission=definition.view_key,
                id=query.validated_data["id"],
            )
            found = [] if option is None else [option]
        else:
            found = options.search(
                provider,
                user=request.user,
                permission=definition.view_key,
                search=query.validated_data["search"],
                limit=OPTION_LIMIT,
            )
        return Response(ReportOptionSerializer(found, many=True).data)


class ReportRunView(ReportCatalogView):
    @extend_schema(
        operation_id="reports_catalog_run",
        summary="Run a report",
        request=ReportConfigSerializer,
        responses={200: ReportRunSerializer},
    )
    def post(self, request: Request, key: str) -> Response:
        """The report's rows for the caller's own access, at most 1,000 of them."""
        definition = self.report_for(request, key)
        body = ReportConfigSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        run = run_report(
            definition=definition,
            user=request.user,
            tenant=request.tenant,
            config=parse_config(definition, body.validated_data, user=request.user, mode="view"),
            on=request.tenant.local_date(),
            mode="view",
            limit=ROW_LIMIT,
        )
        return Response(ReportRunSerializer(run).data)
