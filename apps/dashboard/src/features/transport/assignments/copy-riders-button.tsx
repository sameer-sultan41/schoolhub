"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { CalendarSync } from "lucide-react";

import { ASSIGNMENT_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { RouteRecord } from "@/services";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";
import { CopyRidersDialog } from "./copy-riders-dialog";

/** "Copy riders to next session" on a route that takes riders, and its dialog. */
export function CopyRidersButton({ route }: { route: RouteRecord }) {
  const t = useTranslations("transport.copyRiders");
  const { data: currentUser } = useCurrentUser();
  const [open, setOpen] = useState(false);

  if (route.status !== TRANSPORT_STATUS_ACTIVE) return null;
  if (!hasPermission(currentUser, ASSIGNMENT_KEYS.assign)) return null;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        <CalendarSync aria-hidden="true" />
        {t("open")}
      </Button>
      {open && <CopyRidersDialog open onOpenChange={setOpen} route={route} />}
    </>
  );
}
