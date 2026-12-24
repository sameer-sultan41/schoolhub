"""Routes for `/application-documents` (module doc §16).

The colon-actions come before `*router.urls` so the router's detail pattern does not
swallow them.
"""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.admissions.application_documents.viewset import ApplicationDocumentViewSet

router = SimpleRouter(trailing_slash=False)
router.register(
    "application-documents", ApplicationDocumentViewSet, basename="application-documents"
)

urlpatterns = [
    path(
        "application-documents/<uuid:pk>:verify",
        ApplicationDocumentViewSet.as_view({"post": "verify"}),
        name="application-documents-verify",
    ),
    path(
        "application-documents/<uuid:pk>:reject",
        ApplicationDocumentViewSet.as_view({"post": "reject"}),
        name="application-documents-reject",
    ),
    path(
        "application-documents/<uuid:pk>:download",
        ApplicationDocumentViewSet.as_view({"post": "download"}),
        name="application-documents-download",
    ),
    *router.urls,
]
