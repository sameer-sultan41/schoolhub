from __future__ import annotations

from django.db import transaction
from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.library.titles.viewset import (
    BookTitleAskViewSet,
    BookTitleExportViewSet,
    BookTitleImportViewSet,
    BookTitleViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register("book-titles", BookTitleViewSet, basename="book-titles")

# Colon actions come first: the router's detail pattern also matches a colon.
urlpatterns = [
    path(
        "book-titles:import",
        BookTitleImportViewSet.as_view({"post": "create"}),
        name="book-titles-import",
    ),
    path(
        "book-titles:export",
        BookTitleExportViewSet.as_view({"post": "create"}),
        name="book-titles-export",
    ),
    # `non_atomic_requests`: no transaction is open while the AI provider is called.
    path(
        "book-titles:ask",
        transaction.non_atomic_requests(BookTitleAskViewSet.as_view({"post": "ask"})),
        name="book-titles-ask",
    ),
    path(
        "book-titles/<uuid:pk>:merge",
        BookTitleViewSet.as_view({"post": "merge"}),
        name="book-titles-merge",
    ),
    *router.urls,
]
