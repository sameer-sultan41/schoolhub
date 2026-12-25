"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { TEMPLATE_CREATE } from "./template-permissions";

/** Title and "New template". Fails closed: disabled, with a `title` saying why, until the
 * viewer's permissions are known. */
export function TemplatesToolbar() {
  const t = useTranslations("certificates.templates");
  const tCommon = useTranslations("common");
  const { data: currentUser, isError } = useCurrentUser();

  function createButton() {
    const content = (
      <>
        <Plus aria-hidden="true" />
        {t("actions.create")}
      </>
    );
    if (!currentUser) {
      return (
        <span title={tCommon(isError ? "permissionsLoadFailed" : "permissionsLoading")}>
          <Button variant="primary" disabled>
            {content}
          </Button>
        </span>
      );
    }
    if (!hasPermission(currentUser, TEMPLATE_CREATE)) return null;
    return (
      <Button variant="primary" asChild>
        <Link href={Paths.CERTIFICATES_TEMPLATE_NEW}>{content}</Link>
      </Button>
    );
  }

  return (
    <Toolbar>
      <ToolbarHeading title={t("title")} description={t("summary")} />
      <ToolbarActions>{createButton()}</ToolbarActions>
    </Toolbar>
  );
}
