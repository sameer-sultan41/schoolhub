"""Routes of the anonymous admissions API, mounted at `/api/v1/public/admissions/`.

`TenantMiddleware` exempts `/api/v1/public/`; these views resolve the school themselves.
"""

from django.urls import URLPattern, path

from apps.admissions.public.views import PublicCampaignListView, PublicEnquiryCreateView

urlpatterns: list[URLPattern] = [
    path("campaigns", PublicCampaignListView.as_view(), name="public-admissions-campaigns"),
    path("enquiries", PublicEnquiryCreateView.as_view(), name="public-admissions-enquiries"),
]
