from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.library.circulation.viewset import CopyIssueViewSet
from apps.library.copies.viewset import BookCopyViewSet

router = SimpleRouter(trailing_slash=False)
router.register("book-copies", BookCopyViewSet, basename="book-copies")

# Colon actions come first: the router's detail pattern also matches a colon.
urlpatterns = [
    path(
        "book-copies:labels",
        BookCopyViewSet.as_view({"post": "labels"}),
        name="book-copies-labels",
    ),
    path(
        "book-copies/<uuid:pk>:issue",
        CopyIssueViewSet.as_view({"post": "issue"}),
        name="book-copies-issue",
    ),
    *router.urls,
]
