"use client";

import { EmptyState } from "@schoolhub/ui";
import { Bus } from "lucide-react";
import { useTranslations } from "next-intl";

import { ChildGate } from "@/features/portal/shell/child-gate";
import type { PortalChild } from "@/services";
import { RideCard } from "./ride-card";

/** One child's rides and requests, from the summary the shell already loaded. */
export function PortalTransport() {
  return <ChildGate>{(child) => <ChildTransport transport={child.transport} />}</ChildGate>;
}

function ChildTransport({ transport }: Pick<PortalChild, "transport">) {
  const t = useTranslations("portal.transport");

  // The tab is hidden while the module is off; this is a kept link or a typed address.
  if (transport === null) {
    return <EmptyState icon={Bus} title={t("offTitle")} description={t("offDescription")} />;
  }
  return (
    <section className="space-y-4">
      <h1 className="font-heading text-xl font-semibold text-foreground">{t("title")}</h1>
      {transport.rides.length === 0 ? (
        <EmptyState icon={Bus} title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <ul className="space-y-3" aria-label={t("rides")}>
          {transport.rides.map((ride) => (
            <RideCard key={ride.id} ride={ride} />
          ))}
        </ul>
      )}
    </section>
  );
}
