"""Routes for `/leads` (module doc §16).

The colon-actions come before `*router.urls` so the router's detail pattern does not
swallow them.
"""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.admissions.leads.viewset import LeadImportViewSet, LeadViewSet

router = SimpleRouter(trailing_slash=False)
router.register("leads", LeadViewSet, basename="leads")

urlpatterns = [
    path("leads:import", LeadImportViewSet.as_view({"post": "create"}), name="leads-import"),
    path("leads/<uuid:pk>:convert", LeadViewSet.as_view({"post": "convert"}), name="leads-convert"),
    *router.urls,
]
