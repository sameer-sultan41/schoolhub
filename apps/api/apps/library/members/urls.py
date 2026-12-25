from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.library.members.viewset import LibraryMemberViewSet

router = SimpleRouter(trailing_slash=False)
router.register("library-members", LibraryMemberViewSet, basename="library-members")

urlpatterns = [
    *router.urls,
]
