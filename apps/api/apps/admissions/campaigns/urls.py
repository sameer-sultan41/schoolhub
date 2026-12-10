"""Routes for `/admission-campaigns` (module doc §16).

The colon-actions come before `*router.urls` so the router's detail pattern does not
swallow them.
"""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.admissions.campaigns.viewset import AdmissionCampaignViewSet

router = SimpleRouter(trailing_slash=False)
router.register("admission-campaigns", AdmissionCampaignViewSet, basename="admission-campaigns")

urlpatterns = [
    *(
        path(
            f"admission-campaigns/<uuid:pk>:{verb}",
            AdmissionCampaignViewSet.as_view({"post": verb}),
            name=f"admission-campaigns-{verb}",
        )
        for verb in ("publish", "close", "clone")
    ),
    *router.urls,
]
