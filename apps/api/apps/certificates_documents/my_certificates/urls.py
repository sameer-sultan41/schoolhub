"""Routes for `/my-certificates` (module doc §16)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.certificates_documents.my_certificates.viewset import MyCertificateViewSet

router = SimpleRouter(trailing_slash=False)
router.register("my-certificates", MyCertificateViewSet, basename="my-certificates")

urlpatterns = [
    path(
        "my-certificates:options",
        MyCertificateViewSet.as_view({"get": "template_options"}),
        name="my-certificates-options",
    ),
    path(
        "my-certificates/<uuid:pk>:cancel",
        MyCertificateViewSet.as_view({"post": "cancel"}),
        name="my-certificates-cancel",
    ),
    path(
        "my-certificates/<uuid:pk>:download",
        MyCertificateViewSet.as_view({"get": "download"}),
        name="my-certificates-download",
    ),
    *router.urls,
]
