"use client";

import type { AuthenticatedUser } from "@schoolhub/types";

import { hasPermission } from "@/lib/permissions";
import type { CertificateMergeField } from "@/services";
import { useChainRoles } from "@/features/certificates/shared/use-chain-roles";
import { TEMPLATE_CREATE } from "@/features/certificates/templates/template-permissions";
import { AiDraftPanel } from "./ai-draft-panel";
import { BodySection } from "./body-section";
import { IdentitySection } from "./identity-section";
import { LayoutSection } from "./layout-section";
import { MergeFieldsSection } from "./merge-fields-section";
import { RulesSection } from "./rules-section";
import { SignatoriesSection } from "./signatories-section";
import type { TemplateSectionProps } from "./template-form";
import type { AiDraft } from "./use-ai-draft";

interface TemplateFieldsProps extends TemplateSectionProps {
  currentUser: AuthenticatedUser;
  isNew: boolean;
  catalogue: readonly CertificateMergeField[];
  catalogueFailed: boolean;
  aiDraft: AiDraft;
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
  aiDraft,
  isUploading,
  onUploadingChange,
}: TemplateFieldsProps) {
  const chainRoles = useChainRoles(currentUser);
  const canDraftWithAi = editable && hasPermission(currentUser, TEMPLATE_CREATE);

  return (
    <>
      <IdentitySection form={form} editable={editable} isNew={isNew} catalogue={catalogue} />
      {canDraftWithAi && <AiDraftPanel form={form} aiDraft={aiDraft} />}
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
      <RulesSection form={form} editable={editable} {...chainRoles} />
    </>
  );
}
