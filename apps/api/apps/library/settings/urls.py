"""Routes for `/library-settings`."""

from django.urls import path

from apps.library.settings.viewset import LibrarySettingsView

urlpatterns = [
    path("library-settings", LibrarySettingsView.as_view(), name="library-settings"),
]
