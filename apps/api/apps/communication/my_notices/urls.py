"""Routes for `/my-notices`; `/notices/{id}:acknowledge` is declared in `notices/urls.py`."""

from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.communication.my_notices.viewset import MyNoticeViewSet

router = SimpleRouter(trailing_slash=False)
router.register("my-notices", MyNoticeViewSet, basename="my-notice")

urlpatterns = router.urls
