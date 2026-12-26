"""Routes for `/my-notices`, and the acknowledgement on `/notices/{id}`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.communication.my_notices.viewset import MyNoticeViewSet

router = SimpleRouter(trailing_slash=False)
router.register("my-notices", MyNoticeViewSet, basename="my-notice")

urlpatterns = [
    path(
        "notices/<uuid:pk>:acknowledge",
        MyNoticeViewSet.as_view({"post": "acknowledge"}),
        name="notices-acknowledge",
    ),
    *router.urls,
]
