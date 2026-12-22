"""Routes for `/generated-documents` (module doc §16)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.certificates_documents.documents.viewset import GeneratedDocumentViewSet

router = SimpleRouter(trailing_slash=False)
router.register("generated-documents", GeneratedDocumentViewSet, basename="generated-documents")

urlpatterns = [
    path(
        "generated-documents/<uuid:pk>:preview",
        GeneratedDocumentViewSet.as_view({"get": "preview"}),
        name="generated-documents-preview",
    ),
    path(
        "generated-documents/<uuid:pk>:cancel",
        GeneratedDocumentViewSet.as_view({"post": "cancel"}),
        name="generated-documents-cancel",
    ),
    *router.urls,
]
