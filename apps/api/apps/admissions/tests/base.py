"""Shared setup for the admissions tests.

Builds the minimum graph an application is meaningful inside: a campus, a session, a
class, an open campaign for that session, and one application to that campaign. The
acting user has the module flag on and no permissions; tests grant what they assert.
"""

from __future__ import annotations

from rest_framework.test import APITestCase

from apps.admissions.models import AdmissionDecision, Application, Enquiry, Lead
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    AdmissionDecisionFactory,
    ApplicationFactory,
    CampusFactory,
    ClassFactory,
    EnquiryFactory,
    LeadFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from apps.admissions.views import FEATURE
from apps.school_organization.tests.factories import grant_default_role
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import RecordScope, User, UserRole
from core.tenancy.context import tenant_context


class AdmissionsAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, FEATURE)

        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.session = AcademicSessionFactory(tenant=self.tenant, is_current=True)
            self.school_class = ClassFactory(tenant=self.tenant)
            self.campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=self.session,
                target_class_ids=[str(self.school_class.pk)],
            )
            self.application = ApplicationFactory(
                tenant=self.tenant, admission_campaign=self.campaign, school_class=self.school_class
            )

    # ---- helpers ----------------------------------------------------------

    def allow(self, *keys: str) -> None:
        grant(self.user, *keys)

    def allow_everything(self) -> None:
        """Every key this module declares, so a denial can only come from tenancy or a rule."""
        from core.rbac.registry import registry

        self.allow(*(spec.key for spec in registry.for_module("admissions")))

    def make_application(self, **overrides) -> Application:
        fields = {
            "tenant": self.tenant,
            "admission_campaign": self.campaign,
            "school_class": self.school_class,
        }
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return ApplicationFactory(**fields)

    def make_decision(self, **overrides) -> AdmissionDecision:
        fields = {"tenant": self.tenant, "application": self.application}
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return AdmissionDecisionFactory(**fields)

    def make_enquiry(self, **overrides) -> Enquiry:
        with tenant_context(self.tenant.id):
            return EnquiryFactory(tenant=self.tenant, **overrides)

    def make_lead(self, **overrides) -> Lead:
        with tenant_context(self.tenant.id):
            return LeadFactory(tenant=self.tenant, **overrides)

    def make_staff(self, slug: str, *, campus=None) -> User:
        """A user holding the default role ``slug``: school-wide, or on ``campus`` only."""
        user = UserFactory(tenant=self.tenant)
        if campus is None:
            grant_default_role(user, slug)
        else:
            grant_default_role(user, slug, scope=RecordScope.CAMPUS)
            UserRole.objects.filter(user=user).update(scope_ref=campus.pk)
            evict_rbac_caches([user.pk])
        return user
