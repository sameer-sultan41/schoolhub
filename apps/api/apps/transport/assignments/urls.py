from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.transport.assignments.viewset import (
    StudentTransportViewSet,
    TransportAssignmentViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register(
    "student-transport-assignments",
    TransportAssignmentViewSet,
    basename="student-transport-assignments",
)

urlpatterns = [
    path(
        "students/<uuid:pk>:assign-transport",
        StudentTransportViewSet.as_view({"post": "assign_transport"}),
        name="students-assign-transport",
    ),
    path(
        "student-transport-assignments:bulk-assign",
        TransportAssignmentViewSet.as_view({"post": "bulk_assign"}),
        name="student-transport-assignments-bulk-assign",
    ),
    path(
        "student-transport-assignments:copy-riders",
        TransportAssignmentViewSet.as_view({"get": "preview_copy", "post": "copy_riders"}),
        name="student-transport-assignments-copy-riders",
    ),
    path(
        "student-transport-assignments/<uuid:pk>:end",
        TransportAssignmentViewSet.as_view({"post": "end"}),
        name="student-transport-assignments-end",
    ),
    path(
        "student-transport-assignments/<uuid:pk>:approve",
        TransportAssignmentViewSet.as_view({"post": "approve"}),
        name="student-transport-assignments-approve",
    ),
    path(
        "student-transport-assignments/<uuid:pk>:reject",
        TransportAssignmentViewSet.as_view({"post": "reject"}),
        name="student-transport-assignments-reject",
    ),
    *router.urls,
]
