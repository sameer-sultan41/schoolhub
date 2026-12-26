"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AuthenticatedUser } from "@schoolhub/types";
import { Button } from "@schoolhub/ui";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { hasPermission } from "@/lib/permissions";
import type { CertificateTemplate } from "@/services";
import { useTemplateLocaleLabel } from "@/features/certificates/templates/template-labels";
import {
  TEMPLATE_DELETE,
  TEMPLATE_UPDATE,
} from "@/features/certificates/templates/template-permissions";
import { TemplateStatusBadge } from "@/features/certificates/templates/template-status-badge";
import { ActivateDialog } from "./activate-dialog";
import { BackToTemplates } from "./back-to-templates";
import { DeactivateDialog } from "./deactivate-dialog";
import { NewVersionButton } from "./new-version-button";
import { PreviewButton } from "./preview-button";

interface TemplateHeaderProps {
  template: CertificateTemplate;
  currentUser: AuthenticatedUser;
  hasUnsavedChanges: boolean;
  onChanged: (changed: CertificateTemplate, message: string) => void;
}

/** The version's name, state and actions, each offered only to a holder of its permission key.
 * All but a new version act on the saved draft, so they wait for unsaved changes to be saved. */
export function TemplateHeader({
  template,
  currentUser,
  hasUnsavedChanges,
  onChanged,
}: TemplateHeaderProps) {
  const t = useTranslations("certificates.templates");
  const localeLabel = useTemplateLocaleLabel();
  const [dialog, setDialog] = useState<"activate" | "deactivate" | null>(null);
  const canUpdate = hasPermission(currentUser, TEMPLATE_UPDATE);
  const isDraft = template.status === "draft";
  const isInUse = isDraft || template.status === "active";

  function closeDialog() {
    setDialog(null);
  }

  return (
    <div className="space-y-3">
      <BackToTemplates />
      <Toolbar>
        <div className="space-y-1.5">
          <ToolbarHeading
            title={template.name}
            description={t("list.nameMeta", {
              code: template.code,
              version: template.version,
              locale: localeLabel(template.locale),
            })}
          />
          <TemplateStatusBadge status={template.status} />
        </div>
        <ToolbarActions>
          <PreviewButton templateId={template.id} hasUnsavedChanges={hasUnsavedChanges} />
          {canUpdate && !isDraft && <NewVersionButton templateId={template.id} />}
          {isInUse && hasPermission(currentUser, TEMPLATE_DELETE) && (
            <Button
              variant="outline-danger"
              disabled={hasUnsavedChanges}
              onClick={() => {
                setDialog("deactivate");
              }}
            >
              {t("actions.deactivate")}
            </Button>
          )}
          {canUpdate && isDraft && (
            <Button
              variant="primary"
              disabled={hasUnsavedChanges}
              onClick={() => {
                setDialog("activate");
              }}
            >
              {t("actions.activate")}
            </Button>
          )}
        </ToolbarActions>
      </Toolbar>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {isDraft && hasUnsavedChanges && t("unsavedNote")}
        {!isDraft && t("readOnlyNote")}
      </p>
      {dialog === "activate" && (
        <ActivateDialog template={template} onClose={closeDialog} onActivated={onChanged} />
      )}
      {dialog === "deactivate" && (
        <DeactivateDialog template={template} onClose={closeDialog} onDeactivated={onChanged} />
      )}
    </div>
  );
}
