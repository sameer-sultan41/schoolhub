from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.library.categories.viewset import BookCategoryViewSet

router = SimpleRouter(trailing_slash=False)
router.register("book-categories", BookCategoryViewSet, basename="book-categories")

urlpatterns = [
    *router.urls,
]
