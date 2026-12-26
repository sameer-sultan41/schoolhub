from django.urls import path

from apps.transport.settings.viewset import (
    TransportExpenseCategoriesView,
    TransportFeeHeadsView,
    TransportSettingsView,
)

urlpatterns = [
    path("transport-settings", TransportSettingsView.as_view(), name="transport-settings"),
    path(
        "transport-settings/fee-heads",
        TransportFeeHeadsView.as_view(),
        name="transport-settings-fee-heads",
    ),
    path(
        "transport-settings/expense-categories",
        TransportExpenseCategoriesView.as_view(),
        name="transport-settings-expense-categories",
    ),
]
