"""Routes for `/generated-documents` (module doc §16)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.certificates_documents.documents.viewset import GeneratedDocumentViewSet

router = SimpleRouter(trailing_slash=False)
router.register("generated-documents", GeneratedDocumentViewSet, basename="generated-documents")

urlpatterns = [
    path(
        "generated-documents:bulk-approve",
        GeneratedDocumentViewSet.as_view({"post": "bulk_approve"}),
        name="generated-documents-bulk-approve",
    ),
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
    path(
        "generated-documents/<uuid:pk>:submit-for-approval",
        GeneratedDocumentViewSet.as_view({"post": "submit_for_approval"}),
        name="generated-documents-submit-for-approval",
    ),
    path(
        "generated-documents/<uuid:pk>:approve",
        GeneratedDocumentViewSet.as_view({"post": "approve"}),
        name="generated-documents-approve",
    ),
    path(
        "generated-documents/<uuid:pk>:reject",
        GeneratedDocumentViewSet.as_view({"post": "reject"}),
        name="generated-documents-reject",
    ),
    path(
        "generated-documents/<uuid:pk>:issue",
        GeneratedDocumentViewSet.as_view({"post": "issue"}),
        name="generated-documents-issue",
    ),
    path(
        "generated-documents/<uuid:pk>:reassign",
        GeneratedDocumentViewSet.as_view({"post": "reassign"}),
        name="generated-documents-reassign",
    ),
    path(
        "generated-documents/<uuid:pk>/eligible-approvers",
        # The whole list, so no paging or filters.
        GeneratedDocumentViewSet.as_view(
            {"get": "eligible_approvers"}, pagination_class=None, filter_backends=[]
        ),
        name="generated-documents-eligible-approvers",
    ),
    *router.urls,
]
