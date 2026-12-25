"""`/report-deliveries/{id}` and `:download` (module doc §16), for the recipient only.

The page a scheduled report's notice opens. `core.reports.access` checks the recipient again at
the download, and `/reports/{key}:run` does when they read the report on screen.
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

from apps.reporting_analytics.catalog.viewset import ReportCatalogView
from apps.reporting_analytics.deliveries.serializers import ReportDeliverySerializer
from apps.reporting_analytics.models import ReportDelivery
from apps.reporting_analytics.schedules.delivery import audit_details
from core.api.exceptions import Conflict
from core.api.viewsets import ActionResponse
from core.audit.services import record_audit
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.reports.access import EXPORT_KEY

if TYPE_CHECKING:
    from rest_framework.request import Request


def _own_delivery(request: Request, delivery_id: uuid.UUID) -> ReportDelivery:
    """404 for anyone but the recipient, whoever they are."""
    delivery = (
        ReportDelivery.objects.alive()
        .filter(pk=delivery_id, user_id=request.user.pk)
        .select_related("run__schedule__saved_report", "file")
        .first()
    )
    if delivery is None:
        raise NotFound("You have no scheduled report with this id.")
    return delivery


class ReportDeliveryView(ReportCatalogView):
    @extend_schema(
        operation_id="report_deliveries_retrieve",
        summary="Read a scheduled report sent to you",
        responses=ReportDeliverySerializer,
    )
    def get(self, request: Request, delivery_id: uuid.UUID) -> Response:
        """Its report, dates and filters, and whether it has a file you can download."""
        return Response(ReportDeliverySerializer(_own_delivery(request, delivery_id)).data)


class ReportDeliveryDownloadView(ReportCatalogView):
    required_permission = EXPORT_KEY

    @extend_schema(
        operation_id="report_deliveries_download",
        summary="Get a download link for a scheduled report sent to you",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(description="Not sent to you, or its file is gone."),
            409: OpenApiResponse(description="conflict: it was sent without a file."),
        },
    )
    def post(self, request: Request, delivery_id: uuid.UUID) -> Response:
        """Only for the recipient, while they may still export the report."""
        delivery = _own_delivery(request, delivery_id)
        self.report_for(request, delivery.report_key, mode="export")
        if delivery.file_id is None:
            raise Conflict("This scheduled report has no file to download.")
        file = servable_file(delivery.file)
        if file is None:
            raise NotFound("The file of this scheduled report is no longer available.")
        details = audit_details(delivery) | {"file_id": str(file.pk)}
        record_audit(request, "export_download", delivery, after=details)
        response = ActionResponse.ok({"download_url": get_download_url(file)})
        # The link works for whoever holds it.
        response["Cache-Control"] = "no-store"
        return response
