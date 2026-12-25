from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.library.catalogue.viewset import LibraryCatalogueViewSet

router = SimpleRouter(trailing_slash=False)
router.register("library-catalogue", LibraryCatalogueViewSet, basename="library-catalogue")

urlpatterns = [
    *router.urls,
]
