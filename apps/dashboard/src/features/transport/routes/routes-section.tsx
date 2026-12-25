"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { ROUTE_KEYS } from "@/features/transport/transport-permissions";
import { RouteFormDialog } from "./route-form-dialog";
import { RoutesTable } from "./routes-table";

/** `/transport/routes`: the routes and whether each can run today, and adding one. */
export function RoutesSection() {
  const t = useTranslations("transport.routes");
  return (
    <>
      <SectionToolbar
        title={t("title")}
        description={t("summary")}
        addLabel={t("add")}
        createKey={ROUTE_KEYS.create}
        renderAddDialog={(onOpenChange) => <RouteFormDialog open onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <RoutesTable />
      </Suspense>
    </>
  );
}
