"""Routes for the bulk actions on `/generated-documents` (module doc §16)."""

from django.urls import path

from apps.certificates_documents.bulk.viewset import DocumentBulkViewSet

urlpatterns = [
    path(
        "generated-documents:bulk-generate",
        DocumentBulkViewSet.as_view({"post": "bulk_generate"}),
        name="generated-documents-bulk-generate",
    ),
    path(
        "generated-documents:bulk-submit",
        DocumentBulkViewSet.as_view({"post": "bulk_submit"}),
        name="generated-documents-bulk-submit",
    ),
    path(
        "generated-documents:bulk-issue",
        DocumentBulkViewSet.as_view({"post": "bulk_issue"}),
        name="generated-documents-bulk-issue",
    ),
]
