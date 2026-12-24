"""Routes of the anonymous admissions API, mounted at `/api/v1/public/admissions/`.

`TenantMiddleware` exempts `/api/v1/public/`; these views resolve the school themselves.
The applicant's own application is the singular `application`, chosen by the
`X-Application-Token` header rather than a path id (D5).
"""

from django.urls import URLPattern, path

from apps.admissions.public.application_views import (
    PublicApplicationConfirmOfferView,
    PublicApplicationCreateView,
    PublicApplicationSubmitView,
    PublicApplicationView,
    PublicApplicationWithdrawView,
    PublicExchangeLinkView,
    PublicRequestLinkView,
)
from apps.admissions.public.document_views import (
    PublicDocumentConfirmView,
    PublicDocumentUploadView,
)
from apps.admissions.public.views import PublicCampaignListView, PublicEnquiryCreateView

urlpatterns: list[URLPattern] = [
    path("campaigns", PublicCampaignListView.as_view(), name="public-admissions-campaigns"),
    path("enquiries", PublicEnquiryCreateView.as_view(), name="public-admissions-enquiries"),
    path(
        "applications",
        PublicApplicationCreateView.as_view(),
        name="public-admissions-applications",
    ),
    path("application", PublicApplicationView.as_view(), name="public-admissions-application"),
    path(
        "application/documents",
        PublicDocumentUploadView.as_view(),
        name="public-admissions-application-documents",
    ),
    path(
        "application/documents/<uuid:upload_id>:confirm",
        PublicDocumentConfirmView.as_view(),
        name="public-admissions-application-documents-confirm",
    ),
    path(
        "application:submit",
        PublicApplicationSubmitView.as_view(),
        name="public-admissions-application-submit",
    ),
    path(
        "application:confirm-offer",
        PublicApplicationConfirmOfferView.as_view(),
        name="public-admissions-application-confirm-offer",
    ),
    path(
        "application:withdraw",
        PublicApplicationWithdrawView.as_view(),
        name="public-admissions-application-withdraw",
    ),
    path(
        "application:request-link",
        PublicRequestLinkView.as_view(),
        name="public-admissions-application-request-link",
    ),
    path(
        "application:exchange-link",
        PublicExchangeLinkView.as_view(),
        name="public-admissions-application-exchange-link",
    ),
]
