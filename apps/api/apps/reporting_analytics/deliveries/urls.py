"""Routes for `/report-deliveries/{id}` and `:download`."""

from django.urls import path

from apps.reporting_analytics.deliveries.viewset import (
    ReportDeliveryDownloadView,
    ReportDeliveryView,
)

urlpatterns = [
    path(
        "report-deliveries/<uuid:delivery_id>",
        ReportDeliveryView.as_view(),
        name="report-delivery",
    ),
    path(
        "report-deliveries/<uuid:delivery_id>:download",
        ReportDeliveryDownloadView.as_view(),
        name="report-delivery-download",
    ),
]
