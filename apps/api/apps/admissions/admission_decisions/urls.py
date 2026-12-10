"""Routes for `/admission-decisions` (module doc §16).

The colon-actions come before `*router.urls` so the router's detail pattern does not
swallow them.
"""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.admissions.admission_decisions.viewset import AdmissionDecisionViewSet

router = SimpleRouter(trailing_slash=False)
router.register("admission-decisions", AdmissionDecisionViewSet, basename="admission-decisions")

urlpatterns = [
    path(
        "admission-decisions/<uuid:pk>:approve",
        AdmissionDecisionViewSet.as_view({"post": "approve"}),
        name="admission-decisions-approve",
    ),
    path(
        "admission-decisions/<uuid:pk>:return",
        AdmissionDecisionViewSet.as_view({"post": "return_decision"}),
        name="admission-decisions-return",
    ),
    *router.urls,
]
