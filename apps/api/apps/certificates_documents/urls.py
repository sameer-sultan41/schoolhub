from django.urls import include, path

urlpatterns = [
    path("", include("apps.certificates_documents.documents.urls")),
    path("", include("apps.certificates_documents.settings.urls")),
    path("", include("apps.certificates_documents.templates.urls")),
]
