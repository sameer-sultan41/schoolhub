"""Routes for `/applications` (module doc §16).

The colon-actions come before `*router.urls` so the router's detail pattern does not
swallow them.
"""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.admissions.applications.viewset import ApplicationViewSet

router = SimpleRouter(trailing_slash=False)
router.register("applications", ApplicationViewSet, basename="applications")


urlpatterns = [
    path(
        "applications/<uuid:pk>:submit",
        ApplicationViewSet.as_view({"post": "submit"}),
        name="applications-submit",
    ),
    path(
        "applications/<uuid:pk>:withdraw",
        ApplicationViewSet.as_view({"post": "withdraw"}),
        name="applications-withdraw",
    ),
    path(
        "applications/<uuid:pk>:review",
        ApplicationViewSet.as_view({"post": "review"}),
        name="applications-review",
    ),
    path(
        "applications/<uuid:pk>:reissue-token",
        ApplicationViewSet.as_view({"post": "reissue_token"}),
        name="applications-reissue-token",
    ),
    *router.urls,
]
