"""Query and row shapes for `/reports/admissions-<kind>` (module doc §13, §16)."""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.models import EnquirySource
from apps.admissions.reports import services
from core.exports.tabular import FORMATS


class AdmissionReportQuerySerializer(serializers.Serializer):
    """§13's filters. `format` is read only by the export `POST`.

    The view passes its kind as ``context["kind"]``: a filter that kind does not take is a
    400 on the field rather than silently ignored.
    """

    campaign_id = serializers.UUIDField(required=False)
    academic_session_id = serializers.UUIDField(required=False)
    campus_id = serializers.UUIDField(required=False)
    class_id = serializers.UUIDField(required=False)
    source = serializers.ChoiceField(choices=EnquirySource.choices, required=False)
    stage = serializers.CharField(
        required=False,
        max_length=30,
        help_text="A lead stage (lead-pipeline) or an application status (application-register).",
    )
    date_from = serializers.DateField(required=False)
    date_to = serializers.DateField(required=False)
    format = serializers.ChoiceField(choices=list(FORMATS), required=False, default="csv")

    def validate(self, attrs: dict) -> dict:
        kind = self.context["kind"]
        allowed = services.FILTERS_BY_KIND[kind]
        errors = {
            name: f"The {kind} report does not take this filter."
            for name in attrs
            if name != "format" and name not in allowed
        }
        stage = attrs.get("stage")
        if stage and "stage" not in errors and stage not in services.STAGE_CHOICES[kind]:
            errors["stage"] = f"Expected one of: {', '.join(services.STAGE_CHOICES[kind])}."
        date_from, date_to = attrs.get("date_from"), attrs.get("date_to")
        if date_from and date_to and date_from > date_to:
            errors["date_to"] = "Must be on or after date_from."
        if errors:
            raise serializers.ValidationError(errors)
        return attrs

    def report_filters(self, *, timezone: str) -> services.AdmissionReportFilters:
        data = self.validated_data
        return services.AdmissionReportFilters(
            timezone=timezone,
            **{
                name: data.get(name)
                for name in (
                    "campaign_id",
                    "academic_session_id",
                    "campus_id",
                    "class_id",
                    "source",
                    "stage",
                    "date_from",
                    "date_to",
                )
            },
        )


_RATE = {"max_digits": 7, "decimal_places": 2, "allow_null": True}


class FunnelRowSerializer(serializers.Serializer):
    stage = serializers.CharField(
        help_text="enquiry, lead, application, interviewed, accepted or enrolled, in that order."
    )
    count = serializers.IntegerField()
    conversion_rate = serializers.DecimalField(
        **_RATE, help_text="Percent of the stage before; null when that stage is empty."
    )
    overall_rate = serializers.DecimalField(**_RATE, help_text="Percent of enquiries.")


class CampaignPerformanceRowSerializer(serializers.Serializer):
    campaign_id = serializers.UUIDField()
    campaign_name = serializers.CharField()
    academic_session = serializers.CharField()
    campus = serializers.CharField()
    status = serializers.CharField()
    enquiries = serializers.IntegerField()
    leads = serializers.IntegerField()
    applications = serializers.IntegerField()
    interviewed = serializers.IntegerField()
    accepted = serializers.IntegerField()
    enrolled = serializers.IntegerField()
    conversion_rate = serializers.DecimalField(**_RATE, help_text="Enrolled per application.")
    seats_target = serializers.IntegerField(allow_null=True)
    seats_filled = serializers.IntegerField()
    seat_fill_rate = serializers.DecimalField(**_RATE)


class LeadPipelineRowSerializer(serializers.Serializer):
    owner_id = serializers.UUIDField(allow_null=True)
    owner_name = serializers.CharField(allow_blank=True)
    stage = serializers.CharField()
    leads = serializers.IntegerField()
    overdue_follow_ups = serializers.IntegerField()


class ApplicationRegisterRowSerializer(serializers.Serializer):
    application_id = serializers.UUIDField()
    application_no = serializers.CharField()
    applicant_name = serializers.CharField()
    guardian_name = serializers.CharField()
    guardian_phone = serializers.CharField()
    campaign_name = serializers.CharField()
    class_name = serializers.CharField()
    campus = serializers.CharField(allow_blank=True)
    status = serializers.CharField()
    submitted_at = serializers.DateTimeField(allow_null=True)
    documents_verified = serializers.IntegerField()
    documents_pending = serializers.IntegerField()
    documents_rejected = serializers.IntegerField()
    interview_status = serializers.CharField(allow_blank=True)
    interview_score = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True)
    decision = serializers.CharField(allow_blank=True)
    decision_status = serializers.CharField(allow_blank=True)
    offer_expires_at = serializers.DateTimeField(allow_null=True)


class InterviewOutcomeRowSerializer(serializers.Serializer):
    date = serializers.DateField()
    interviewer_id = serializers.UUIDField()
    interviewer_name = serializers.CharField()
    scheduled = serializers.IntegerField()
    completed = serializers.IntegerField()
    no_show = serializers.IntegerField()
    canceled = serializers.IntegerField()
    recommended = serializers.IntegerField()
    average_score = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True)


class WaitlistRowSerializer(serializers.Serializer):
    campaign_name = serializers.CharField()
    class_name = serializers.CharField()
    waitlist_position = serializers.IntegerField(allow_null=True)
    application_no = serializers.CharField()
    applicant_name = serializers.CharField()
    waitlisted_at = serializers.DateTimeField(allow_null=True)
    offers_lapsed_in_class = serializers.IntegerField()
    last_lapsed_offer_expired_at = serializers.DateTimeField(allow_null=True)


class ReportMetaSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=services.REPORT_KINDS)
    row_count = serializers.IntegerField()


ROW_SERIALIZERS: dict[str, type[serializers.Serializer]] = {
    services.FUNNEL: FunnelRowSerializer,
    services.CAMPAIGN_PERFORMANCE: CampaignPerformanceRowSerializer,
    services.LEAD_PIPELINE: LeadPipelineRowSerializer,
    services.APPLICATION_REGISTER: ApplicationRegisterRowSerializer,
    services.INTERVIEW_OUTCOMES: InterviewOutcomeRowSerializer,
    services.WAITLIST: WaitlistRowSerializer,
}
