from django.urls import include, path

urlpatterns = [
    path("", include("apps.certificates_documents.approvals.urls")),
    path("", include("apps.certificates_documents.bulk.urls")),
    path("", include("apps.certificates_documents.documents.urls")),
    path("", include("apps.certificates_documents.my_certificates.urls")),
    path("", include("apps.certificates_documents.public.urls")),
    path("", include("apps.certificates_documents.registry.urls")),
    path("", include("apps.certificates_documents.reports.urls")),
    path("", include("apps.certificates_documents.settings.urls")),
    path("", include("apps.certificates_documents.templates.urls")),
]
