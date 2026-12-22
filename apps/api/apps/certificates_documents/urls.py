from django.urls import include, path

urlpatterns = [
    path("", include("apps.certificates_documents.settings.urls")),
]
