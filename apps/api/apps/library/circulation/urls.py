from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.library.circulation.viewset import BookIssueViewSet

router = SimpleRouter(trailing_slash=False)
router.register("book-issues", BookIssueViewSet, basename="book-issues")

urlpatterns = [
    path(
        "book-issues/<uuid:pk>:return",
        BookIssueViewSet.as_view({"post": "return_copy"}),
        name="book-issues-return",
    ),
    path(
        "book-issues/<uuid:pk>:renew",
        BookIssueViewSet.as_view({"post": "renew"}),
        name="book-issues-renew",
    ),
    path(
        "book-issues/<uuid:pk>:mark-lost",
        BookIssueViewSet.as_view({"post": "mark_lost"}),
        name="book-issues-mark-lost",
    ),
    *router.urls,
]
