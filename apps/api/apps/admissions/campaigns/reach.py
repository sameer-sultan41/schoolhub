"""Which campaigns a request body may name (ADR-0031).

An enquiry, a lead and `:convert` carry an `admission_campaign_id`. Resolving it
through `AdmissionCampaign.objects` checks the school but not the caller's record
scope, so a campus-B user could attach, or probe, a campus-A campaign. These
helpers resolve it under the campaign viewset's own scope settings instead.
"""

from __future__ import annotations

from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from rest_framework import serializers

from apps.admissions.campaigns.viewset import AdmissionCampaignViewSet
from apps.admissions.models import AdmissionCampaign
from core.rbac.permissions import AnyOf, required_declaration, scope_queryset

CAMPAIGN_VIEW = "admissions.campaign.view"


def reachable_campaigns(user, permission: str | AnyOf) -> QuerySet[AdmissionCampaign]:
    """Live campaigns ``user`` reaches under `admissions.campaign.view` or ``permission``.

    ``permission`` is the route's own key, so a role holding it without the campaign
    read key (reception and `enquiry.create`, §4) is still narrowed by that role's scope.
    """
    campaigns = AdmissionCampaign.objects.alive()
    scope = AdmissionCampaignViewSet.scope_kwargs()
    # Two scoped reads ORed: what either key reaches (ADR-0031 decision 7's union).
    return scope_queryset(campaigns, user, permission=CAMPAIGN_VIEW, **scope) | scope_queryset(
        campaigns, user, permission=permission, **scope
    )


def _campaigns_for(request, view) -> QuerySet[AdmissionCampaign]:
    declared = required_declaration(request, view) if request and view else None
    if declared is None:
        return AdmissionCampaign.objects.none()
    return reachable_campaigns(request.user, declared)


# Narrows `admission_campaign_id` to `reachable_campaigns` for the request's route. An
# id outside the caller's reach is the field's 400 "does not exist", the same answer as
# another school's id; without a request (the OpenAPI schema) it resolves nothing. A
# comment, not a docstring: drf-spectacular would publish a docstring on every subclass.
class ScopedCampaignSerializer(serializers.Serializer):
    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        field = self.fields["admission_campaign_id"]
        if isinstance(field, serializers.RelatedField):
            field.queryset = _campaigns_for(self.context.get("request"), self.context.get("view"))


def resolve_campaign(request, view, campaign_id) -> AdmissionCampaign:
    """The campaign a colon action names; a 404 when the caller cannot reach it."""
    return get_object_or_404(_campaigns_for(request, view), pk=campaign_id)
