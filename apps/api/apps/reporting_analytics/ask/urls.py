"""Route for `/reports:query`."""

from django.db import transaction
from django.urls import path

from apps.reporting_analytics.ask.viewset import ReportQuestionView

urlpatterns = [
    # `non_atomic_requests`: no transaction is open while the AI provider is called.
    path(
        "reports:query",
        transaction.non_atomic_requests(ReportQuestionView.as_view()),
        name="report-question",
    ),
]
