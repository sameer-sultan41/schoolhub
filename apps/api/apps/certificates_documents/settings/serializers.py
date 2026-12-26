"""Serializers for `/certificate-settings`."""

from __future__ import annotations

from rest_framework import serializers

from core.approvals.chain import MAX_CHAIN_STEPS, MIN_CHAIN_STEPS, validate_chain
from core.approvals.serializers import ChainStepSerializer


class CertificateSettingsSerializer(serializers.Serializer):
    """`GET /certificate-settings`: the effective values, defaults applied."""

    default_approval_chain = ChainStepSerializer(many=True, read_only=True)
    tc_requires_clear_dues = serializers.BooleanField(
        read_only=True,
        help_text="True: a transfer certificate is refused while the student owes fees.",
    )


class CertificateSettingsUpdateSerializer(serializers.Serializer):
    """`PATCH /certificate-settings`: any subset of the keys.

    A null chain returns to the default, one step that any approver may decide. The default
    chain never has a `reports_to` step, because it also covers students.
    """

    default_approval_chain = ChainStepSerializer(
        many=True,
        required=False,
        allow_null=True,
        min_length=MIN_CHAIN_STEPS,
        max_length=MAX_CHAIN_STEPS,
    )
    tc_requires_clear_dues = serializers.BooleanField(required=False)

    def validate_default_approval_chain(self, value: list | None) -> list | None:
        return None if value is None else validate_chain(value, allow_reports_to=False)
