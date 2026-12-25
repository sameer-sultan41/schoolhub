"use client";

import { useTranslations } from "next-intl";
import { useWatch } from "react-hook-form";

import { FormChainField } from "@/components/chain-editor/form-chain-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import type { CertificateApproverRole } from "@/services";
import {
  CERTIFICATE_NO_APPROVAL_CATEGORY,
  CERTIFICATE_ONE_PER_SESSION_CATEGORY,
  CERTIFICATE_TEMPLATE_LIMITS,
} from "@/services/modules/certificates/certificates-constant";
import {
  chainAllowsReportsTo,
  templateNeedsApproval,
} from "@/services/modules/certificates/certificates.schema";
import type { TemplateSectionProps } from "./template-form";

interface RulesSectionProps extends TemplateSectionProps {
  roles: readonly CertificateApproverRole[];
  rolesUnavailable: boolean;
  rolesHidden: boolean;
}

/** Who approves a certificate, who may ask for one, and how it is numbered. */
export function RulesSection({
  form,
  editable,
  roles,
  rolesUnavailable,
  rolesHidden,
}: RulesSectionProps) {
  const t = useTranslations("certificates.templates");
  const [category, subject, requiresApproval, useDefaultChain] = useWatch({
    control: form.control,
    name: ["category", "subject_type", "requires_approval", "use_default_chain"],
  });
  const isStudent = subject === "student";
  const isTransfer = category === CERTIFICATE_ONE_PER_SESSION_CATEGORY;

  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-medium">{t("sections.rules")}</legend>
      {category === CERTIFICATE_NO_APPROVAL_CATEGORY && (
        <FormSwitchField
          form={form}
          name="requires_approval"
          label={t("rules.requiresApproval")}
          description={t("rules.requiresApprovalHint")}
        />
      )}
      {templateNeedsApproval({ category, requires_approval: requiresApproval }) && (
        <>
          <FormSwitchField
            form={form}
            name="use_default_chain"
            label={t("rules.useDefaultChain")}
            description={t("rules.useDefaultChainHint")}
          />
          {!useDefaultChain && (
            <FormChainField
              form={form}
              name="approval_chain"
              label={t("rules.chain")}
              roles={roles}
              rolesUnavailable={rolesUnavailable}
              rolesHidden={rolesHidden}
              allowReportsTo={chainAllowsReportsTo(subject)}
              reportsToNote={t("rules.reportsToNote")}
              disabled={!editable}
            />
          )}
        </>
      )}
      {isStudent && (
        <>
          <FormSwitchField
            form={form}
            name="requestable_in_portal"
            label={t("rules.requestable")}
            description={t("rules.requestableHint")}
          />
          <FormSwitchField
            form={form}
            name="one_per_session"
            label={t("rules.onePerSession")}
            description={t(isTransfer ? "rules.onePerSessionFixed" : "rules.onePerSessionHint")}
            disabled={isTransfer}
          />
        </>
      )}
      <FormTextField
        form={form}
        name="serial_format"
        label={t("rules.serialFormat")}
        description={t("rules.serialFormatHint")}
        maxLength={CERTIFICATE_TEMPLATE_LIMITS.serialFormat}
      />
    </fieldset>
  );
}
