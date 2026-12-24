"""`ApplicationViewSet` — `/applications` (module doc §6, §11, §16; D3, D5, D8).

Thin: every rule lives in `services.py`. Status moves only through the colon-actions,
each checked against the D8 matrix. A late create or submit needs
`admissions.campaign.update` on that campaign, and is audited as `late_override`.
"""

from __future__ import annotations

from urllib.parse import quote

from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.applications import services
from apps.admissions.applications.filters import ApplicationFilterSet
from apps.admissions.applications.serializers import (
    ApplicationDetailSerializer,
    ApplicationSerializer,
    IssuedTokenSerializer,
    ReviewApplicationSerializer,
    SubmitApplicationSerializer,
    SubmittedApplicationSerializer,
    WithdrawApplicationSerializer,
)
from apps.admissions.applications.services import LATE_OVERRIDE_STATUSES
from apps.admissions.campaigns.reach import reachable_campaigns
from apps.admissions.campaigns.viewset import AdmissionCampaignViewSet
from apps.admissions.models import AdmissionCampaign, Application, SubmittedVia
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from apps.website_cms.urls_builder import platform_site_url
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import assert_campus_in_reach, holds_key_for, scope_queryset

#: Holding this on the campaign lets staff take an application outside its window (§11).
LATE_OVERRIDE_KEY = "admissions.campaign.update"


class ApplicationViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    # The manager, not a queryset: the tenant filter is applied per request (see get_queryset).
    queryset = Application.objects
    serializer_class = ApplicationSerializer
    filterset_class = ApplicationFilterSet
    search_fields = ["application_no", "applicant_name", "guardian_name", "guardian_phone"]
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "submitted_at", "status", "applicant_name", "application_no"]
    ordering = ["-created_at"]
    # Null campus = the campaign spans every campus, so a campus-scoped reader still sees it.
    scope_campus_field = "campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = "admissions.application.view"
    required_permission_map = {
        "create": "admissions.application.create",
        "partial_update": "admissions.application.update",
        "submit": "admissions.application.update",
        "withdraw": "admissions.application.update",
        "review": "admissions.application.update",
        "reissue_token": "admissions.application.update",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("admission_campaign")

    def get_serializer_class(self):
        return ApplicationDetailSerializer if self.action == "retrieve" else ApplicationSerializer

    # ---- the campaign named in a create -------------------------------------

    def _campaigns(self):
        """Campaigns the caller reaches, as for `:convert` (`campaigns/reach.py`, ADR-0031)."""
        return reachable_campaigns(self.request.user, "admissions.application.create")

    def get_serializer_context(self) -> dict:
        context = super().get_serializer_context()
        # A callable, so nothing is resolved until a create validates its body.
        context["campaigns"] = self._campaigns
        return context

    def _assert_campus_in_reach(self, serializer, action: str) -> None:
        """The application's campus must be one the route's key reaches; 400 on `campus_id`.

        The same check campaign writes make (`assert_campus_in_reach`). A null campus counts
        too: it makes the application readable on every campus, so only a role holding the
        key at `all` may leave it empty. An empty campus takes the campaign's, as placement
        does.
        """
        data = serializer.validated_data
        if action != "create" and "campus" not in data:
            return
        campaign = data.get("admission_campaign") or serializer.instance.admission_campaign
        # Placement fills an empty campus from the campaign's own, when it has one.
        campus = data.get("campus") or campaign.campus
        if campus is not None and campus.deleted_at is not None:
            raise ValidationError({"campus_id": "This campus no longer exists."})
        key = self.required_permission_map[action]
        campus_id = campus.pk if campus is not None else None
        assert_campus_in_reach(self.request.user, key, campus_id, field="campus_id")

    # ---- the late override ------------------------------------------------

    def _late_override(self, campaign: AdmissionCampaign) -> tuple[bool, bool]:
        """(late, override held): whether the window is shut, and whether the actor may pass."""
        late = services.needs_late_override(campaign, on=self.request.tenant.local_date())
        # Held on this campaign, under the campaign list's own scope (ADR-0031).
        held = late and holds_key_for(
            self.request.user,
            LATE_OVERRIDE_KEY,
            campaign,
            **AdmissionCampaignViewSet.scope_kwargs(),
        )
        return late, held

    def _audit_late(self, application: Application, step: str, reason: str = "") -> None:
        after = {
            "step": step,
            "admission_campaign_id": str(application.admission_campaign_id),
            "on": self.request.tenant.local_date().isoformat(),
        }
        if reason:
            after["override_reason"] = reason
        record_audit(self.request, "late_override", application, after=after)

    # ---- CRUD -------------------------------------------------------------

    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self._assert_campus_in_reach(serializer, "create")
        campaign = serializer.validated_data["admission_campaign"]
        late, held = self._late_override(campaign)
        application = services.create_application(
            campaign=campaign,
            data=serializer.validated_data,
            submitted_via=SubmittedVia.DASHBOARD,
            actor_id=request.user.pk,
            tenant_id=request.tenant.pk,
            actor_has_late_override=held,
        )
        data = self.get_serializer(application).data
        record_audit(request, "create", application, after=data)
        if late:
            self._audit_late(application, "create")
        return Response({"data": data}, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer) -> None:
        self._assert_campus_in_reach(serializer, "partial_update")
        before = self.get_serializer(serializer.instance).data
        application = services.update_application(
            application=serializer.instance,
            data=serializer.validated_data,
            actor_id=self.request.user.pk,
        )
        serializer.instance = application
        record_audit(self.request, "update", application, before=before, after=serializer.data)

    # ---- colon-actions ----------------------------------------------------

    @extend_schema(
        request=SubmitApplicationSerializer, responses={200: SubmittedApplicationSerializer}
    )
    def submit(self, request: Request, pk: str | None = None) -> Response:
        """`POST /applications/{id}:submit` — `draft → submitted`; duplicates in `meta`.

        A late submit by a `campaign.update` holder needs `override_reason`, kept in the
        `late_override` audit entry; anyone else is refused for the campaign, as before.
        """
        application = self.get_object()
        body = SubmitApplicationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        late, held = self._late_override(application.admission_campaign)
        reason = body.validated_data.get("override_reason", "").strip()
        campaign = application.admission_campaign
        if late and held and campaign.status in LATE_OVERRIDE_STATUSES and not reason:
            raise ValidationError(
                {"override_reason": "Give the reason for submitting after the window."}
            )
        readable = scope_queryset(
            Application.objects.alive(),
            request.user,
            permission="admissions.application.view",
            **self.scope_kwargs(),
        )
        submitted = services.submit_application(
            application=application,
            actor_id=request.user.pk,
            duplicates_among=readable,
            actor_has_late_override=held,
        )
        application = submitted.application
        data = self.get_serializer(application).data
        record_audit(request, "submit", application, after=data)
        if late:
            self._audit_late(application, "submit", reason)
        duplicates = [str(row.pk) for row in submitted.duplicates]
        return Response(
            {"data": data, "meta": {"message": "Application submitted.", "duplicates": duplicates}}
        )

    @extend_schema(request=WithdrawApplicationSerializer, responses={200: ApplicationSerializer})
    def withdraw(self, request: Request, pk: str | None = None) -> Response:
        """`POST /applications/{id}:withdraw` — any state up to `accepted`, with a reason."""
        application = self.get_object()
        body = WithdrawApplicationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        reason = body.validated_data["reason"]
        before = self.get_serializer(application).data
        application = services.withdraw_application(
            application=application, reason=reason, actor_id=request.user.pk
        )
        after = self.get_serializer(application).data
        # The free text stays in `withdrawal_reason`; the append-only audit gets its length.
        record_audit(
            request,
            "withdraw",
            application,
            before=before,
            after={**after, "reason_length": len(reason)},
        )
        return ActionResponse.ok(after, message="Application withdrawn.")

    @extend_schema(request=ReviewApplicationSerializer, responses={200: ApplicationSerializer})
    def review(self, request: Request, pk: str | None = None) -> Response:
        """`POST /applications/{id}:review` — into `under_review`, recording the reviewer."""
        application = self.get_object()
        body = ReviewApplicationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        before = self.get_serializer(application).data
        application = services.review_application(
            application=application,
            review_notes=body.validated_data.get("review_notes"),
            actor_id=request.user.pk,
        )
        after = self.get_serializer(application).data
        record_audit(request, "review", application, before=before, after=after)
        return ActionResponse.ok(after, message="Application under review.")

    @extend_schema(request=None, responses={200: IssuedTokenSerializer})
    def reissue_token(self, request: Request, pk: str | None = None) -> Response:
        """`POST /applications/{id}:reissue-token` — a new tracking token, shown once (D5).

        The previous token stops working. The desk hands this one to a parent with no
        email (a link or QR code); it is never stored or logged.
        """
        application = self.get_object()
        raw = services.issue_public_token(application)
        record_audit(
            request,
            "reissue_token",
            application,
            after={"application_no": application.application_no},
        )
        # The token rides in the fragment the website's tracking page reads (`#t=`), which no
        # server or log sees; the same host as the emailed link.
        tracking_url = platform_site_url(
            request.tenant, f"/admissions/track#t={quote(raw, safe='')}"
        )
        response = ActionResponse.ok(
            {"token": raw, "tracking_url": tracking_url}, message="Tracking token reissued."
        )
        # A bearer credential: never cached (RFC 6749 §5.1).
        response["Cache-Control"] = "no-store"
        return response
