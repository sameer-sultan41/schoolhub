"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { UsersRound } from "lucide-react";

import { ASSIGNMENT_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { BulkAssignDialog } from "./bulk-assign-dialog";

/** "Bulk assign" beside "Assign student", and its dialog. */
export function BulkAssignButton() {
  const t = useTranslations("transport.bulk");
  const { data: currentUser } = useCurrentUser();
  const [open, setOpen] = useState(false);

  if (!hasPermission(currentUser, ASSIGNMENT_KEYS.assign)) return null;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        <UsersRound aria-hidden="true" />
        {t("open")}
      </Button>
      {open && <BulkAssignDialog open onOpenChange={setOpen} />}
    </>
  );
}
