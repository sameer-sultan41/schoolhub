from django.urls import path

from apps.student_management.portal_invitations.filters import GuardianPlacementFilterSet
from apps.student_management.portal_invitations.viewset import GuardianInvitationViewSet

urlpatterns = [
    path(
        "guardian-invitations",
        GuardianInvitationViewSet.as_view({"get": "list"}),
        name="guardian-invitations",
    ),
    path(
        "guardian-invitations:bulk-send",
        GuardianInvitationViewSet.as_view({"post": "bulk_send"}),
        name="guardian-invitations-bulk-send",
    ),
    path(
        "guardian-invitations/summary",
        GuardianInvitationViewSet.as_view(
            {"get": "summary"},
            filterset_class=GuardianPlacementFilterSet,
            pagination_class=None,
        ),
        name="guardian-invitations-summary",
    ),
    path(
        "guardian-invitations/selection",
        GuardianInvitationViewSet.as_view({"get": "selection"}, pagination_class=None),
        name="guardian-invitations-selection",
    ),
]
