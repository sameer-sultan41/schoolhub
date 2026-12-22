"""Routes for the admissions module (module doc §16).

Pure aggregator: each resource declares its routes in its own package's ``urls.py``
and is included here as it ships.
"""

from django.urls import include, path

urlpatterns = [
    path("", include("apps.admissions.campaigns.urls")),
    path("", include("apps.admissions.enquiries.urls")),
    path("", include("apps.admissions.leads.urls")),
    path("", include("apps.admissions.applications.urls")),
    path("", include("apps.admissions.application_documents.urls")),
    path("", include("apps.admissions.interviews.urls")),
    path("", include("apps.admissions.admission_decisions.urls")),
    path("", include("apps.admissions.reports.urls")),
    # The applicant's anonymous API; `website_cms.cors` grants its browser CORS by prefix.
    path("public/admissions/", include("apps.admissions.public.urls")),
]
