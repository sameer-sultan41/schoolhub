"""Routes for the library module (module doc §16).

Pure aggregator: every resource declares its own routes in its own package's ``urls.py``.
"""

from django.urls import include, path

urlpatterns = [
    path("", include("apps.library.categories.urls")),
    path("", include("apps.library.titles.urls")),
    path("", include("apps.library.copies.urls")),
    path("", include("apps.library.settings.urls")),
]
