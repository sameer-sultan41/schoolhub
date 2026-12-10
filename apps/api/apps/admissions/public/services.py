"""Rules for the anonymous admissions API (module doc §16, D2).

Called inside `bound_website_tenant`, so every query below is the bound school's alone:
another school's campaign or class id finds nothing, and is refused like an unknown one.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass
from decimal import Decimal

from django.db.models import QuerySet
from rest_framework.exceptions import ValidationError

from apps.admissions.campaigns.services import class_admission_error
from apps.admissions.enquiries.services import create_enquiry
from apps.admissions.models import AdmissionCampaign, CampaignStatus, Enquiry, EnquirySource
from apps.school_organization.models import Class
from core.tenancy.models import Tenant

#: The enquiry fields the public form may set; the rest are staff-only.
ENQUIRY_FIELDS = ("enquirer_name", "phone", "email", "child_name", "child_dob", "message")


@dataclass(frozen=True)
class PublicClass:
    id: uuid.UUID
    name: str


@dataclass(frozen=True)
class PublicCampaign:
    id: uuid.UUID
    name: str
    description: str
    start_date: datetime.date
    end_date: datetime.date
    application_fee: Decimal | None
    form_schema: dict
    required_documents: list[str]
    classes: list[PublicClass]


def open_campaigns_queryset(*, today: datetime.date) -> QuerySet[AdmissionCampaign]:
    """Campaigns on the website that take applications ``today``: published, open, in dates."""
    return AdmissionCampaign.objects.alive().filter(
        status=CampaignStatus.OPEN,
        is_published_on_website=True,
        start_date__lte=today,
        end_date__gte=today,
    )


def open_campaigns(*, today: datetime.date) -> list[PublicCampaign]:
    """The open campaigns with their target classes, in two queries whatever the count."""
    campaigns = list(open_campaigns_queryset(today=today).order_by("start_date", "name"))
    class_ids = {str(pk) for campaign in campaigns for pk in campaign.target_class_ids}
    classes = [
        PublicClass(id=pk, name=name)
        for pk, name in Class.objects.alive()
        .filter(pk__in=class_ids, is_active=True)
        .order_by("level", "name")
        .values_list("pk", "name")
    ]
    return [_public_campaign(campaign, classes) for campaign in campaigns]


def _public_campaign(campaign: AdmissionCampaign, classes: list[PublicClass]) -> PublicCampaign:
    targets = {str(pk) for pk in campaign.target_class_ids}
    return PublicCampaign(
        id=campaign.pk,
        name=campaign.name,
        description=campaign.description,
        start_date=campaign.start_date,
        end_date=campaign.end_date,
        application_fee=campaign.application_fee,
        form_schema=campaign.form_schema,
        required_documents=list(campaign.required_documents),
        classes=[row for row in classes if str(row.id) in targets],
    )


def create_public_enquiry(*, tenant: Tenant, data: dict) -> Enquiry:
    """A `website` enquiry; a named campaign must be open on the site, a class one it admits.

    The notification to staff is `create_enquiry`'s, sent after commit.
    """
    errors: dict[str, str] = {}
    campaign = None
    campaign_id = data.get("admission_campaign_id")
    if campaign_id is not None:
        campaign = open_campaigns_queryset(today=tenant.local_date()).filter(pk=campaign_id).first()
        if campaign is None:
            errors["admission_campaign_id"] = "This campaign is not taking enquiries."
    school_class = None
    class_id = data.get("class_id")
    if class_id is not None:
        school_class = Class.objects.alive().filter(pk=class_id, is_active=True).first()
        if school_class is None:
            errors["class_id"] = "Not an active class of this school."
        elif campaign is not None and (problem := class_admission_error(campaign, school_class)):
            errors["class_id"] = problem
    if errors:
        raise ValidationError(errors)
    fields = {field: data[field] for field in ENQUIRY_FIELDS if field in data}
    return create_enquiry(
        data={**fields, "admission_campaign": campaign, "school_class": school_class},
        source=EnquirySource.WEBSITE,
        actor_id=None,
        tenant_id=tenant.pk,
    )
