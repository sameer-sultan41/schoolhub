"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Plus, Users } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { canPrepareDocuments } from "./document-actions";

export interface DocumentsToolbarProps {
  onPrepare: () => void;
  onPrepareMany: () => void;
}

/** Title, and preparing one document or many. Fails closed: disabled, with a `title` saying why,
 * until the viewer's permissions are known. */
export function DocumentsToolbar({ onPrepare, onPrepareMany }: DocumentsToolbarProps) {
  const t = useTranslations("certificates.documents");
  const tCommon = useTranslations("common");
  const { data: currentUser, isError } = useCurrentUser();
  const isUnknown = currentUser === undefined;

  return (
    <Toolbar>
      <ToolbarHeading title={t("title")} description={t("summary")} />
      <ToolbarActions>
        {(isUnknown || canPrepareDocuments(currentUser)) && (
          <span
            className="flex flex-wrap items-center gap-2"
            title={
              isUnknown
                ? tCommon(isError ? "permissionsLoadFailed" : "permissionsLoading")
                : undefined
            }
          >
            <Button variant="outline" disabled={isUnknown} onClick={onPrepareMany}>
              <Users aria-hidden="true" />
              {t("actions.prepareMany")}
            </Button>
            <Button variant="primary" disabled={isUnknown} onClick={onPrepare}>
              <Plus aria-hidden="true" />
              {t("actions.prepare")}
            </Button>
          </span>
        )}
      </ToolbarActions>
    </Toolbar>
  );
}
