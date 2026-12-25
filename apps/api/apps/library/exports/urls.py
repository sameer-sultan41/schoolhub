"""Routes for `/library-exports` (module doc §16)."""

from django.urls import path

from apps.library.exports.viewset import LibraryExportViewSet

urlpatterns = [
    path(
        "library-exports/<uuid:pk>:download",
        LibraryExportViewSet.as_view({"post": "download"}),
        name="library-exports-download",
    ),
]
