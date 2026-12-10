"""Routes for `/enquiries` (module doc §16).

The colon-actions come before `*router.urls` so the router's detail pattern does not
swallow them.
"""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.admissions.enquiries.viewset import EnquiryViewSet

router = SimpleRouter(trailing_slash=False)
router.register("enquiries", EnquiryViewSet, basename="enquiries")

urlpatterns = [
    path(
        "enquiries/<uuid:pk>:convert-to-lead",
        EnquiryViewSet.as_view({"post": "convert_to_lead"}),
        name="enquiries-convert-to-lead",
    ),
    path(
        "enquiries/<uuid:pk>:merge",
        EnquiryViewSet.as_view({"post": "merge"}),
        name="enquiries-merge",
    ),
    *router.urls,
]
