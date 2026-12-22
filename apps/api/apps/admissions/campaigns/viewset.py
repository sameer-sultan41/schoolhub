"""`AdmissionCampaignViewSet` — `/admission-campaigns` (module doc §5.1, §6, §16).

Thin: every rule lives in `services.py`. Status and publishing move only through
`:publish` and `:close`; `:clone` copies a campaign into another session as a draft.
"""

from __future__ import annotations

from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.campaigns import services
from apps.admissions.campaigns.filters import AdmissionCampaignFilterSet
from apps.admissions.campaigns.serializers import (
    AdmissionCampaignSerializer,
    CloneCampaignSerializer,
)
from apps.admissions.models import AdmissionCampaign
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import assert_campus_in_reach


class AdmissionCampaignViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = AdmissionCampaign.objects
    serializer_class = AdmissionCampaignSerializer
    filterset_class = AdmissionCampaignFilterSet
    search_fields = ["name"]
    # A school runs a handful of campaigns a year: bounded, navigated by page number.
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "start_date", "end_date", "status", "created_at"]
    ordering = ["-start_date", "name"]
    # Null campus = every campus, so a campus-scoped reader still sees it.
    scope_campus_field = "campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = "admissions.campaign.view"
    required_permission_map = {
        "create": "admissions.campaign.create",
        "partial_update": "admissions.campaign.update",
        "publish": "admissions.campaign.publish",
        "close": "admissions.campaign.update",
        "clone": "admissions.campaign.create",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return services.with_seats_filled(super().get_queryset().select_related("academic_session"))

    def _annotated(self, campaign: AdmissionCampaign) -> AdmissionCampaign:
        """The row again with `seats_filled`, for a response built from a service result."""
        return services.with_seats_filled(AdmissionCampaign.objects.filter(pk=campaign.pk)).get()

    def _assert_campus_in_reach(self, campus, *, action: str) -> None:
        key = self.required_permission_map[action]
        campus_id = campus.pk if campus else None
        assert_campus_in_reach(self.request.user, key, campus_id, field="campus_id")

    def perform_create(self, serializer) -> None:
        self._assert_campus_in_reach(serializer.validated_data.get("campus"), action="create")
        campaign = services.create_campaign(
            data=serializer.validated_data,
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        serializer.instance = self._annotated(campaign)
        record_audit(self.request, "create", campaign, after=serializer.data)

    def perform_update(self, serializer) -> None:
        # Both the campus the campaign is on and the one it ends up on: claiming a
        # school-wide campaign for one campus would take it from every other.
        self._assert_campus_in_reach(serializer.instance.campus, action="partial_update")
        campus = serializer.validated_data.get("campus", serializer.instance.campus)
        self._assert_campus_in_reach(campus, action="partial_update")
        before = self.get_serializer(serializer.instance).data
        campaign = services.update_campaign(
            campaign=serializer.instance,
            data=serializer.validated_data,
            actor_id=self.request.user.pk,
        )
        serializer.instance = self._annotated(campaign)
        record_audit(self.request, "update", campaign, before=before, after=serializer.data)

    def _lifecycle(self, request: Request, verb: str, message: str) -> Response:
        campaign = self.get_object()
        self._assert_campus_in_reach(campaign.campus, action=verb)
        before = self.get_serializer(campaign).data
        change = services.publish_campaign if verb == "publish" else services.close_campaign
        campaign = change(campaign=campaign, actor_id=request.user.pk)
        after = self.get_serializer(self._annotated(campaign)).data
        record_audit(request, verb, campaign, before=before, after=after)
        return ActionResponse.ok(after, message=message)

    @extend_schema(request=None, responses={200: AdmissionCampaignSerializer})
    def publish(self, request: Request, pk: str | None = None) -> Response:
        """`POST /admission-campaigns/{id}:publish` — on the website, and open if a draft."""
        return self._lifecycle(request, "publish", "Campaign published.")

    @extend_schema(request=None, responses={200: AdmissionCampaignSerializer})
    def close(self, request: Request, pk: str | None = None) -> Response:
        """`POST /admission-campaigns/{id}:close` — stop applications, off the website."""
        return self._lifecycle(request, "close", "Campaign closed.")

    @extend_schema(request=CloneCampaignSerializer, responses={201: AdmissionCampaignSerializer})
    def clone(self, request: Request, pk: str | None = None) -> Response:
        """`POST /admission-campaigns/{id}:clone` — a draft copy in another session (§6)."""
        source = self.get_object()
        body = CloneCampaignSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        self._assert_campus_in_reach(source.campus, action="clone")
        clone = services.clone_campaign(
            source=source,
            academic_session=body.validated_data["academic_session"],
            actor_id=request.user.pk,
            name=body.validated_data.get("name"),
        )
        data = self.get_serializer(self._annotated(clone)).data
        record_audit(request, "create", clone, after=data)
        return ActionResponse.ok(data, message="Campaign cloned.", status=status.HTTP_201_CREATED)
