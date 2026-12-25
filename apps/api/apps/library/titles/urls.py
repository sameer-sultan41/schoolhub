from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.library.titles.viewset import BookTitleViewSet

router = SimpleRouter(trailing_slash=False)
router.register("book-titles", BookTitleViewSet, basename="book-titles")

urlpatterns = [
    *router.urls,
]
