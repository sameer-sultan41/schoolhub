from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.certificates_documents.registry.viewset import IssuedCertificateViewSet

router = SimpleRouter(trailing_slash=False)
router.register("issued-certificates", IssuedCertificateViewSet, basename="issued-certificates")

urlpatterns = [*router.urls]
