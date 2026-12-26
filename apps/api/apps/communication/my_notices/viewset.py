"""Request handling for `/my-notices` and `/notices/{id}:acknowledge` (ADR-0067)."""

from __future__ import annotations

from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.communication.models import Notice
from apps.communication.notices.filters import PortalNoticeFilterSet
from apps.communication.notices.serializers import PortalNoticeSerializer
from apps.communication.notices.services.acknowledge import acknowledge_notice
from apps.communication.notices.services.received import received_notices
from apps.communication.permission_classes import FEATURE, OWN_PREFERENCE_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin


class MyNoticeViewSet(TenantScopedViewSetMixin, viewsets.ReadOnlyModelViewSet):
    """The published notices sent to the caller, staff or family."""

    permission_classes = OWN_PREFERENCE_PERMISSIONS
    queryset = Notice.objects
    serializer_class = PortalNoticeSerializer
    filterset_class = PortalNoticeFilterSet
    search_fields = ["title", "body", "notice_no"]
    ordering_fields = ["published_at", "created_at"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "communication.received-notice.view"
    required_permission_map = {"acknowledge": "communication.notice.acknowledge"}
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        # Not the role scope: `all` would add notices sent to others, and `assigned`, which
        # teachers have, would hide the caller's own.
        return received_notices(self.request.user)

    @extend_schema(request=None, responses={200: None})
    def acknowledge(self, request: Request, pk: str | None = None) -> Response:
        """`POST /notices/{id}:acknowledge`. Idempotent — see `services.acknowledge`."""
        acknowledge_notice(self.get_object(), actor_id=request.user.pk)
        return ActionResponse.ok({}, message="Acknowledged.")
