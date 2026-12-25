"""Routes for `/document-templates` and the built-in catalogues (module doc §16)."""

from django.db import transaction
from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.certificates_documents.templates.draft_view import TemplateDraftView
from apps.certificates_documents.templates.viewset import (
    CertificateMergeFieldsView,
    DocumentTemplateViewSet,
    TemplateStartersView,
)

router = SimpleRouter(trailing_slash=False)
router.register("document-templates", DocumentTemplateViewSet, basename="document-templates")

# `approver-roles` is before the router, whose detail pattern would read it as a primary key.
urlpatterns = [
    path(
        "document-templates/approver-roles",
        DocumentTemplateViewSet.as_view({"get": "approver_roles"}),
        name="document-templates-approver-roles",
    ),
    path(
        "document-templates/<uuid:pk>:activate",
        DocumentTemplateViewSet.as_view({"post": "activate"}),
        name="document-templates-activate",
    ),
    path(
        "document-templates/<uuid:pk>:new-version",
        DocumentTemplateViewSet.as_view({"post": "new_version"}),
        name="document-templates-new-version",
    ),
    path(
        "document-templates/<uuid:pk>:preview",
        DocumentTemplateViewSet.as_view({"post": "preview"}),
        name="document-templates-preview",
    ),
    # The gateway calls the provider with no transaction open (`draft_view`).
    path(
        "document-templates:draft-with-ai",
        transaction.non_atomic_requests(TemplateDraftView.as_view()),
        name="document-templates-draft-with-ai",
    ),
    path("certificate-merge-fields", CertificateMergeFieldsView.as_view()),
    path("document-template-starters", TemplateStartersView.as_view()),
    *router.urls,
]
