"""Shared setup for the anonymous admissions API tests: a live school and an open campaign."""

from __future__ import annotations

import datetime

from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APIClient, APITestCase

from apps.admissions.models import CampaignStatus, Enquiry
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    ClassFactory,
)
from apps.admissions.views import FEATURE
from apps.website_cms.tests.factories import TenantFactory, WebsiteSettingsFactory, enable_feature
from core.idempotency.models import IdempotencyRecord
from core.integrations.captcha.testing import fake_captcha_token
from core.tenancy.context import tenant_context

PLATFORM = "schools.test"
CAMPAIGNS_URL = "/api/v1/public/admissions/campaigns"
ENQUIRIES_URL = "/api/v1/public/admissions/enquiries"
ENQUIRY_ACTION = "admissions-enquiry"
APPLICATIONS_URL = "/api/v1/public/admissions/applications"
APPLICATION_URL = "/api/v1/public/admissions/application"
APPLY_ACTION = "admissions-apply"
SUBMIT_ACTION = "admissions-submit"
REQUEST_LINK_ACTION = "admissions-request-link"
NOTIFY = "apps.admissions.enquiries.services.notify_enquiry_received"


def make_school(slug: str, *, admissions: bool = True):
    """A school whose site is live, with `module.admissions` on unless told otherwise."""
    tenant = TenantFactory(slug=slug)
    enable_feature(tenant, "module.website")
    if admissions:
        enable_feature(tenant, FEATURE)
    with tenant_context(tenant.id):
        WebsiteSettingsFactory(tenant=tenant, is_published=True)
    return tenant


@override_settings(PLATFORM_DOMAIN=PLATFORM)
class PublicAdmissionsCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        cache.clear()
        self.tenant = make_school("greenfield")
        self.origin = f"https://greenfield.{PLATFORM}"
        self.client = APIClient()  # anonymous: no JWT, no machine token
        self.today = self.tenant.local_date()
        with tenant_context(self.tenant.id):
            self.session = AcademicSessionFactory(tenant=self.tenant)
            self.school_class = ClassFactory(tenant=self.tenant, name="Grade 1")
            self.campaign = self.make_campaign(name="Open intake")
        self.key_count = 0

    def make_campaign(self, *, tenant=None, **overrides):
        tenant = tenant or self.tenant
        fields = {
            "tenant": tenant,
            "academic_session": self.session if tenant == self.tenant else None,
            "target_class_ids": [str(self.school_class.pk)] if tenant == self.tenant else [],
            "start_date": self.today - datetime.timedelta(days=10),
            "end_date": self.today + datetime.timedelta(days=10),
            "status": CampaignStatus.OPEN,
            "is_published_on_website": True,
        }
        fields.update(overrides)
        with tenant_context(tenant.id):
            if fields["academic_session"] is None:
                fields["academic_session"] = AcademicSessionFactory(tenant=tenant)
            return AdmissionCampaignFactory(**fields)

    def headers(
        self,
        *,
        slug="greenfield",
        origin="default",
        captcha="default",
        key="default",
        action=ENQUIRY_ACTION,
        token=None,
        **extra,
    ):
        headers = {"HTTP_X_TENANT_SLUG": slug, **extra}
        if token is not None:
            headers["HTTP_X_APPLICATION_TOKEN"] = token
        if origin == "default":
            origin = self.origin
        if origin is not None:
            headers["HTTP_ORIGIN"] = origin
        if captcha == "default":
            captcha = fake_captcha_token(action, f"{slug}.{PLATFORM}")
        if captcha is not None:
            headers["HTTP_CF_TURNSTILE_RESPONSE"] = captcha
        if key == "default":
            self.key_count += 1
            key = f"key-{self.key_count}"
        if key is not None:
            headers["HTTP_IDEMPOTENCY_KEY"] = key
        return headers

    def body(self, **overrides):
        fields = {
            "enquirer_name": "Amina Khan",
            "phone": "+92 300 1234567",
            "email": "amina@example.test",
            "child_name": "Sara",
            "admission_campaign_id": str(self.campaign.pk),
            "class_id": str(self.school_class.pk),
            "message": "Is there a seat in Grade 1?",
        }
        return {**fields, **overrides}

    def list_campaigns(self, **header_overrides):
        headers = self.headers(captcha=None, key=None, **header_overrides)
        return self.client.get(CAMPAIGNS_URL, **headers)

    def post_enquiry(self, body=None, **header_overrides):
        payload = body if body is not None else self.body()
        return self.client.post(
            ENQUIRIES_URL, payload, format="json", **self.headers(**header_overrides)
        )

    def forget_idempotency_records(self) -> None:
        """What a concurrent request sees: it looked before the first stored its record."""
        with tenant_context(self.tenant.id):
            self.assertTrue(IdempotencyRecord.objects.exists())
            IdempotencyRecord.objects.all().delete()

    def stored(self, tenant=None) -> int:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return Enquiry.objects.count()
