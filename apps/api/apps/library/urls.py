"""Routes for the library module (module doc §16).

Pure aggregator: every resource declares its own routes in its own package's ``urls.py``.
"""

from django.urls import include, path

urlpatterns = [
    path("", include("apps.library.categories.urls")),
    path("", include("apps.library.titles.urls")),
    path("", include("apps.library.copies.urls")),
    path("", include("apps.library.members.urls")),
    path("", include("apps.library.circulation.urls")),
    path("", include("apps.library.fines.urls")),
    path("", include("apps.library.stock_audits.urls")),
    path("", include("apps.library.catalogue.urls")),
    path("", include("apps.library.settings.urls")),
    path("", include("apps.library.exports.urls")),
    path("", include("apps.library.reports.urls")),
]
