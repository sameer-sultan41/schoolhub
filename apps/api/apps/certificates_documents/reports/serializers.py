"""`/certificate-reports/{report}`: the filters, the export body and one row shape per report."""

from __future__ import annotations

import datetime

from rest_framework import serializers

from apps.certificates_documents.models import CertificateStatus, TemplateCategory
from apps.certificates_documents.reports.builders import MAX_REPORT_RANGE_DAYS, ReportFilters
from core.exports import tabular


class ReportQuerySerializer(serializers.Serializer):
    """A report with no filters."""

    def filters(self) -> ReportFilters:
        names = ReportFilters.__dataclass_fields__
        return ReportFilters(**{k: v for k, v in self.validated_data.items() if k in names})


class RangeQuerySerializer(ReportQuerySerializer):
    start_date = serializers.DateField(help_text="First day, in the school's time zone.")
    end_date = serializers.DateField(help_text="Last day, included.")

    def validate(self, attrs: dict) -> dict:
        start: datetime.date = attrs["start_date"]
        end: datetime.date = attrs["end_date"]
        if end < start:
            raise serializers.ValidationError({"end_date": "The range ends before it starts."})
        if end == datetime.date.max:
            raise serializers.ValidationError({"end_date": "This date is too far ahead."})
        if (end - start).days + 1 > MAX_REPORT_RANGE_DAYS:
            raise serializers.ValidationError(
                {"end_date": f"The range may span at most {MAX_REPORT_RANGE_DAYS} days."}
            )
        return attrs


class IssuanceQuerySerializer(RangeQuerySerializer):
    certificate_type = serializers.ChoiceField(choices=TemplateCategory.choices, required=False)
    class_id = serializers.UUIDField(
        required=False, help_text="Holders in this class in the certificate's session."
    )
    section_id = serializers.UUIDField(
        required=False, help_text="Holders in this section in the certificate's session."
    )
    issued_by = serializers.UUIDField(
        required=False, help_text="The user who issued the certificate."
    )


class ReportExportSerializer(ReportQuerySerializer):
    format = serializers.ChoiceField(
        choices=[(name, name) for name in tabular.FORMATS], required=False, default="csv"
    )


class RangeExportSerializer(RangeQuerySerializer, ReportExportSerializer):
    pass


class IssuanceExportSerializer(IssuanceQuerySerializer, ReportExportSerializer):
    pass


class IssuanceReportRowSerializer(serializers.Serializer):
    serial_number = serializers.CharField()
    certificate_type = serializers.ChoiceField(choices=TemplateCategory.choices)
    holder_name = serializers.CharField()
    issued_on = serializers.DateField()
    issued_by = serializers.CharField(allow_null=True)
    is_duplicate = serializers.BooleanField()
    status = serializers.ChoiceField(choices=CertificateStatus.choices)


class PendingAgeingReportRowSerializer(serializers.Serializer):
    template_name = serializers.CharField()
    certificate_type = serializers.ChoiceField(choices=TemplateCategory.choices)
    holder_name = serializers.CharField()
    current_level = serializers.IntegerField(allow_null=True)
    level_count = serializers.IntegerField()
    submitted_on = serializers.DateField()
    days_waiting = serializers.IntegerField()


class RevocationReportRowSerializer(serializers.Serializer):
    serial_number = serializers.CharField()
    certificate_type = serializers.ChoiceField(choices=TemplateCategory.choices)
    holder_name = serializers.CharField()
    issued_on = serializers.DateField()
    revoked_on = serializers.DateField()
    revoked_by = serializers.CharField(allow_null=True)
    reason = serializers.CharField()


class TemplateUsageReportRowSerializer(serializers.Serializer):
    template_name = serializers.CharField()
    template_code = serializers.CharField()
    certificate_type = serializers.ChoiceField(choices=TemplateCategory.choices)
    locale = serializers.CharField(help_text="Blank: the school's default language.")
    version = serializers.IntegerField()
    generated_count = serializers.IntegerField(help_text="Documents made, duplicates included.")
    issued_count = serializers.IntegerField(help_text="Those of them that were issued.")
