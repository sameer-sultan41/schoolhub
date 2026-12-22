from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.certificates_documents.registry.viewset import IssuedCertificateViewSet

router = SimpleRouter(trailing_slash=False)
router.register("issued-certificates", IssuedCertificateViewSet, basename="issued-certificates")

urlpatterns = [
    path(
        "issued-certificates/<uuid:pk>:render",
        IssuedCertificateViewSet.as_view({"post": "render"}),
        name="issued-certificates-render",
    ),
    path(
        "issued-certificates/<uuid:pk>:download",
        IssuedCertificateViewSet.as_view({"get": "download"}),
        name="issued-certificates-download",
    ),
    path(
        "issued-certificates/<uuid:pk>:revoke",
        IssuedCertificateViewSet.as_view({"post": "revoke"}),
        name="issued-certificates-revoke",
    ),
    path(
        "issued-certificates/<uuid:pk>:issue-duplicate",
        IssuedCertificateViewSet.as_view({"post": "issue_duplicate"}),
        name="issued-certificates-issue-duplicate",
    ),
    *router.urls,
]
