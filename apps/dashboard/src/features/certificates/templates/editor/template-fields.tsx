"use client";

import type { AuthenticatedUser } from "@schoolhub/types";

import { hasAnyPermission } from "@/lib/permissions";
import type { CertificateMergeField } from "@/services";
import {
  TEMPLATE_CREATE,
  TEMPLATE_UPDATE,
} from "@/features/certificates/templates/template-permissions";
import { BodySection } from "./body-section";
import { IdentitySection } from "./identity-section";
import { LayoutSection } from "./layout-section";
import { MergeFieldsSection } from "./merge-fields-section";
import { RulesSection } from "./rules-section";
import { SignatoriesSection } from "./signatories-section";
import type { TemplateSectionProps } from "./template-form";
import { useCertificateApproverRoles } from "./use-template-options";

interface TemplateFieldsProps extends TemplateSectionProps {
  currentUser: AuthenticatedUser;
  isNew: boolean;
  catalogue: readonly CertificateMergeField[];
  catalogueFailed: boolean;
  isUploading: boolean;
  onUploadingChange: (rowId: string, uploading: boolean) => void;
}

/** Every input of the template form, the same for a new template, a draft and a read-only
 * version. */
export function TemplateFields({
  currentUser,
  form,
  editable,
  isNew,
  catalogue,
  catalogueFailed,
  isUploading,
  onUploadingChange,
}: TemplateFieldsProps) {
  const canReadRoles = hasAnyPermission(currentUser, [TEMPLATE_CREATE, TEMPLATE_UPDATE]);
  const roles = useCertificateApproverRoles(canReadRoles);

  return (
    <>
      <IdentitySection form={form} editable={editable} isNew={isNew} catalogue={catalogue} />
      <BodySection
        form={form}
        editable={editable}
        catalogue={catalogue}
        catalogueFailed={catalogueFailed}
      />
      <MergeFieldsSection form={form} editable={editable} />
      <LayoutSection form={form} editable={editable} />
      <SignatoriesSection
        form={form}
        editable={editable}
        isUploading={isUploading}
        onUploadingChange={onUploadingChange}
      />
      <RulesSection
        form={form}
        editable={editable}
        roles={roles.data ?? []}
        rolesUnavailable={roles.isError}
        rolesHidden={!canReadRoles}
      />
    </>
  );
}
