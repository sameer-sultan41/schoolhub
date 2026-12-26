from __future__ import annotations

from django.urls import path

from apps.certificates_documents.public.views import PublicCertificateVerifyView

urlpatterns = [
    path(
        "public/certificates:verify",
        PublicCertificateVerifyView.as_view(),
        name="public-certificates-verify",
    ),
]
