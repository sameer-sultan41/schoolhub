"""Serializers for `/document-templates` and the two built-in catalogues."""

from __future__ import annotations

from django.core.validators import RegexValidator
from rest_framework import serializers

from apps.certificates_documents.merge.catalog import MERGE_FIELDS, FieldSource
from apps.certificates_documents.models import DocumentTemplate, SubjectType, TemplateCategory
from apps.certificates_documents.rendering.layout import HeaderAlign, NameSource
from apps.school_organization.serializer_helpers import READ_ONLY_FIELDS
from core.approvals.chain import MAX_CHAIN_STEPS, MIN_CHAIN_STEPS
from core.approvals.serializers import ChainStepSerializer
from core.rbac.models import Role

MAX_BODY_LENGTH = 100_000
MAX_MERGE_FIELDS = 60
MAX_SIGNATORIES = 4
MAX_LABEL_LENGTH = 100
MAX_INSTRUCTIONS_LENGTH = 1000

_code = RegexValidator(
    r"\A[a-z0-9]+(?:[-_][a-z0-9]+)*\Z", "Use lowercase letters, digits, hyphens and underscores."
)
_locale = RegexValidator(
    r"\A[a-z]{2,3}(?:-[A-Z]{2})?\Z", "Use a language code such as en or ur-PK."
)


class TemplateMergeFieldSerializer(serializers.Serializer):
    key = serializers.CharField(max_length=60)
    label = serializers.CharField(
        max_length=MAX_LABEL_LENGTH,
        required=False,
        allow_blank=True,
        default="",
        help_text="Needed for a manual field; a record field's label comes from the catalogue.",
    )
    source = serializers.ChoiceField(choices=FieldSource.choices, read_only=True)
    required = serializers.BooleanField(default=True)
    requester_may_fill = serializers.BooleanField(
        default=False, help_text="Manual fields: the student or guardian may enter it."
    )

    def validate(self, attrs: dict) -> dict:
        """`source` follows from the key, so a request cannot contradict it."""
        record = MERGE_FIELDS.get(attrs["key"])
        if record is not None:
            return {**attrs, "label": record.label, "source": FieldSource.RECORD.value}
        # A key that is neither is refused by name in `assert_merge_fields_are_valid`.
        if attrs["key"].startswith("manual.") and not attrs["label"]:
            raise serializers.ValidationError({"label": "A manual field needs a label."})
        return {**attrs, "source": FieldSource.MANUAL.value}


class TemplateHeaderSerializer(serializers.Serializer):
    show_logo = serializers.BooleanField(default=True)
    show_school_name = serializers.BooleanField(default=True)
    title = serializers.CharField(max_length=150, allow_blank=True, default="")
    subtitle = serializers.CharField(max_length=200, allow_blank=True, default="")
    align = serializers.ChoiceField(choices=HeaderAlign.choices, default=HeaderAlign.CENTER.value)


class TemplateSignatorySerializer(serializers.Serializer):
    title = serializers.CharField(max_length=MAX_LABEL_LENGTH)
    name_source = serializers.ChoiceField(choices=NameSource.choices)
    name = serializers.CharField(max_length=150, allow_blank=True, default="")
    signature_file_id = serializers.UUIDField(
        allow_null=True,
        default=None,
        help_text="A certificates.signature upload; for a fixed name only.",
    )


class DocumentTemplateSerializer(serializers.ModelSerializer):
    code = serializers.CharField(max_length=60, validators=[_code])
    locale = serializers.CharField(
        max_length=10,
        required=False,
        allow_blank=True,
        validators=[_locale],
        help_text="Blank: the school's default language.",
    )
    body_html = serializers.CharField(
        max_length=MAX_BODY_LENGTH,
        help_text="HTML with {{merge.field}} placeholders; disallowed markup is removed.",
    )
    merge_fields = TemplateMergeFieldSerializer(
        many=True, required=False, max_length=MAX_MERGE_FIELDS
    )
    header_config = TemplateHeaderSerializer(required=False)
    signatory_config = TemplateSignatorySerializer(
        many=True, required=False, max_length=MAX_SIGNATORIES
    )
    approval_chain = ChainStepSerializer(
        many=True,
        required=False,
        allow_null=True,
        min_length=MIN_CHAIN_STEPS,
        max_length=MAX_CHAIN_STEPS,
        help_text="Null: the school's default chain.",
    )

    class Meta:
        model = DocumentTemplate
        fields = [
            "id",
            "name",
            "code",
            "category",
            "subject_type",
            "body_html",
            "merge_fields",
            "paper_size",
            "orientation",
            "header_config",
            "signatory_config",
            "locale",
            "version",
            "status",
            "requires_approval",
            "approval_chain",
            "one_per_session",
            "requestable_in_portal",
            "serial_format",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [*READ_ONLY_FIELDS, "version", "status"]


class DocumentTemplateUpdateSerializer(DocumentTemplateSerializer):
    """`PATCH`: any subset of the keys, each key complete.

    Not DRF's `partial`, which would also drop the required keys and the defaults inside
    `merge_fields`, `header_config` and `signatory_config`.
    """

    class Meta(DocumentTemplateSerializer.Meta):
        extra_kwargs = {
            field: {"required": False} for field in ("name", "category", "subject_type")
        }

    code = serializers.CharField(max_length=60, required=False, validators=[_code])
    body_html = serializers.CharField(max_length=MAX_BODY_LENGTH, required=False)


class DocumentTemplateListSerializer(DocumentTemplateSerializer):
    """A list row: everything but the body, which can be 100 KB."""

    class Meta(DocumentTemplateSerializer.Meta):
        fields = [field for field in DocumentTemplateSerializer.Meta.fields if field != "body_html"]

    body_html = None


class CertificateApproverRoleSerializer(serializers.ModelSerializer):
    """A role an approval chain step may name."""

    class Meta:
        model = Role
        fields = ["id", "name"]
        read_only_fields = fields


class CertificateMergeFieldSerializer(serializers.Serializer):
    key = serializers.CharField(read_only=True)
    label = serializers.CharField(read_only=True)
    subject_type = serializers.ChoiceField(
        choices=SubjectType.choices,
        read_only=True,
        allow_null=True,
        help_text="Null: usable on every template.",
    )
    sample = serializers.CharField(read_only=True)


class TemplateStarterSerializer(serializers.Serializer):
    code = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)
    category = serializers.ChoiceField(choices=TemplateCategory.choices, read_only=True)
    subject_type = serializers.ChoiceField(choices=SubjectType.choices, read_only=True)
    body_html = serializers.CharField(read_only=True)
    merge_fields = TemplateMergeFieldSerializer(many=True, read_only=True)
    header_config = TemplateHeaderSerializer(read_only=True)
    signatory_config = TemplateSignatorySerializer(many=True, read_only=True)


class TemplateDraftRequestSerializer(serializers.Serializer):
    category = serializers.ChoiceField(choices=TemplateCategory.choices)
    subject_type = serializers.ChoiceField(choices=SubjectType.choices)
    locale = serializers.CharField(
        max_length=10,
        required=False,
        allow_blank=True,
        default="",
        validators=[_locale],
        help_text="Blank: the school's default language.",
    )
    instructions = serializers.CharField(
        max_length=MAX_INSTRUCTIONS_LENGTH,
        help_text="What the wording should say. Sent to the AI provider, so leave out names.",
    )


class TemplateDraftSerializer(serializers.Serializer):
    """AI-drafted wording for the editor. `ai_generated` is always true, and nothing is saved."""

    body_html = serializers.CharField()
    merge_fields = TemplateMergeFieldSerializer(
        many=True, help_text="The fields the wording uses, as a save must declare them."
    )
    model = serializers.CharField()
    prompt_version = serializers.CharField()
    ai_request_id = serializers.UUIDField()
    ai_generated = serializers.BooleanField()


class TemplateDraftMetaSerializer(serializers.Serializer):
    budget_warning = serializers.BooleanField()


class TemplateDraftResponseSerializer(serializers.Serializer):
    data = TemplateDraftSerializer()
    meta = TemplateDraftMetaSerializer()
