"""The public link a certificate's QR code holds (decision 16)."""

from __future__ import annotations

from urllib.parse import urlencode

from apps.certificates_documents.models import IssuedCertificate
from core.tenancy.urls import platform_app_url


def verification_url(certificate: IssuedCertificate) -> str:
    return platform_app_url(f"/verify?{urlencode({'code': certificate.verification_code})}")
