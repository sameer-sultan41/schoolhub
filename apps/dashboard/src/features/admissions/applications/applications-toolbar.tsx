"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { ApplicationCreateDialog } from "./application-create-dialog";

/** The applications list's title, and entering an application for a holder of
 * `admissions.application.create`. */
export function ApplicationsToolbar() {
  const t = useTranslations("admissions.applications");
  const { data: user } = useCurrentUser();
  const [isCreating, setIsCreating] = useState(false);

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
        {hasPermission(user, "admissions.application.create") && (
          <ToolbarActions>
            <Button
              onClick={() => {
                setIsCreating(true);
              }}
            >
              <Plus aria-hidden="true" />
              {t("form.newTitle")}
            </Button>
          </ToolbarActions>
        )}
      </Toolbar>
      {isCreating && <ApplicationCreateDialog open onOpenChange={setIsCreating} />}
    </>
  );
}
