from django.urls import path

from apps.transport.settings.viewset import TransportFeeHeadsView, TransportSettingsView

urlpatterns = [
    path("transport-settings", TransportSettingsView.as_view(), name="transport-settings"),
    path(
        "transport-settings/fee-heads",
        TransportFeeHeadsView.as_view(),
        name="transport-settings-fee-heads",
    ),
]
