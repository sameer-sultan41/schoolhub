"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { PermissionKey } from "@schoolhub/types";
import { Button } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

export interface SectionToolbarProps {
  title: string;
  description: string;
  addLabel: string;
  /** The key the Add button needs. */
  createKey: PermissionKey;
  /** The create dialog, mounted only while open, closing through `onOpenChange(false)`. */
  renderAddDialog: (onOpenChange: (open: boolean) => void) => ReactNode;
  /** More actions, before Add; each checks its own key. */
  children?: ReactNode;
}

/** A section's title and its Add button (the School structure sections, the platform console's
 * lists). Fails closed: disabled, with a `title` saying why, until the viewer's permissions are
 * known. */
export function SectionToolbar({
  title,
  description,
  addLabel,
  createKey,
  renderAddDialog,
  children,
}: SectionToolbarProps) {
  // A new object per opening: a dialog whose answer comes after it was closed must not close the one
  // opened since.
  const [opening, setOpening] = useState<object | null>(null);
  const onAddOpenChange = (open: boolean) => {
    if (!open) setOpening((current) => (current === opening ? null : current));
  };
  const tCommon = useTranslations("common");

  const { data: currentUser, isError: isCurrentUserError } = useCurrentUser();
  const permissionsKnown = currentUser !== undefined;
  const canCreate = hasPermission(currentUser, createKey);
  const permissionsUnknownTitle = permissionsKnown
    ? undefined
    : isCurrentUserError
      ? tCommon("permissionsLoadFailed")
      : tCommon("permissionsLoading");

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={title} description={description} />
        {(children !== undefined || !permissionsKnown || canCreate) && (
          <ToolbarActions>
            {children}
            {(!permissionsKnown || canCreate) && (
              // On a wrapping `<span>`: a disabled button never shows its own `title`.
              <span title={permissionsUnknownTitle}>
                <Button
                  variant="primary"
                  disabled={!permissionsKnown}
                  onClick={() => {
                    setOpening({});
                  }}
                >
                  <Plus aria-hidden="true" />
                  {addLabel}
                </Button>
              </span>
            )}
          </ToolbarActions>
        )}
      </Toolbar>
      {opening && renderAddDialog(onAddOpenChange)}
    </>
  );
}
