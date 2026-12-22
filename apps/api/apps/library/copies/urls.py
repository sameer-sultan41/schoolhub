from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.library.copies.viewset import BookCopyViewSet

router = SimpleRouter(trailing_slash=False)
router.register("book-copies", BookCopyViewSet, basename="book-copies")

urlpatterns = [
    *router.urls,
]
