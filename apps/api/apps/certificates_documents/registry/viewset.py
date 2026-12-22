"""`/issued-certificates`: the permanent register. A row is made by issuing a document."""

from __future__ import annotations

from rest_framework import mixins, viewsets
from rest_framework.parsers import JSONParser

from apps.certificates_documents.documents.services import VIEW_KEY
from apps.certificates_documents.models import IssuedCertificate
from apps.certificates_documents.registry.filters import IssuedCertificateFilterSet
from apps.certificates_documents.registry.serializers import IssuedCertificateSerializer
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


class IssuedCertificateViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Record scope comes from the holder, a student or staff member (`SubjectScopedModel`)."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = IssuedCertificate.objects
    serializer_class = IssuedCertificateSerializer
    parser_classes = [JSONParser]
    filterset_class = IssuedCertificateFilterSet
    search_fields = [
        "serial_number",
        "holder_name",
        "student__admission_number",
        "staff__employee_number",
    ]
    pagination_class = PageNumberPagination
    ordering = ["-issued_at", "id"]
    ordering_fields = ["issued_at", "serial_number", "status"]
    required_permission = VIEW_KEY
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("generated_document", "academic_session")
