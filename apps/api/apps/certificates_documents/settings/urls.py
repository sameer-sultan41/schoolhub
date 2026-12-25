from django.urls import path

from apps.certificates_documents.settings.viewset import CertificateSettingsView

urlpatterns = [
    path("certificate-settings", CertificateSettingsView.as_view(), name="certificate-settings"),
]
