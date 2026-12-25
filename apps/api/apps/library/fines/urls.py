"""Routes for `/library-fines` (module doc §16)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.library.fines.viewset import LibraryFineViewSet

router = SimpleRouter(trailing_slash=False)
router.register("library-fines", LibraryFineViewSet, basename="library-fines")

urlpatterns = [
    path(
        "library-fines/<uuid:pk>:waive",
        LibraryFineViewSet.as_view({"post": "waive"}),
        name="library-fines-waive",
    ),
    path(
        "library-fines/<uuid:pk>:post",
        LibraryFineViewSet.as_view({"post": "post_to_finance"}),
        name="library-fines-post",
    ),
    *router.urls,
]
