"""Routes for `/interviews` (module doc §16).

The colon-actions come before `*router.urls` so the router's detail pattern does not
swallow them.
"""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.admissions.interviews.viewset import InterviewViewSet

router = SimpleRouter(trailing_slash=False)
router.register("interviews", InterviewViewSet, basename="interviews")

urlpatterns = [
    path(
        "interviews/<uuid:pk>:record-result",
        InterviewViewSet.as_view({"post": "record_result"}),
        name="interviews-record-result",
    ),
    path(
        "interviews/<uuid:pk>:reschedule",
        InterviewViewSet.as_view({"post": "reschedule"}),
        name="interviews-reschedule",
    ),
    path(
        "interviews/<uuid:pk>:cancel",
        InterviewViewSet.as_view({"post": "cancel"}),
        name="interviews-cancel",
    ),
    *router.urls,
]
