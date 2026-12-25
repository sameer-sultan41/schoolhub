"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { UsersRound } from "lucide-react";

import { BulkAssignDialog } from "./bulk-assign-dialog";

/** "Bulk assign" beside "Assign student", and its dialog. */
export function BulkAssignButton() {
  const t = useTranslations("transport.bulk");
  const [open, setOpen] = useState(false);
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
