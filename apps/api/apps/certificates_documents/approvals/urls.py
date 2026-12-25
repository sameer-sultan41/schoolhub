"""Routes for `/certificate-approvals` (module doc §16)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.certificates_documents.approvals.viewset import CertificateApprovalViewSet

router = SimpleRouter(trailing_slash=False)
router.register(
    "certificate-approvals", CertificateApprovalViewSet, basename="certificate-approvals"
)

urlpatterns = [
    path(
        "certificate-approvals/<uuid:pk>:preview",
        CertificateApprovalViewSet.as_view({"get": "preview"}),
        name="certificate-approvals-preview",
    ),
    *router.urls,
]
