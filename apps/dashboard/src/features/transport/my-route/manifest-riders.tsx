"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Phone } from "lucide-react";

import { EMPTY_VALUE } from "@/lib/constants";
import type { RouteManifest } from "@/services";
import { toShortTime } from "@/services/modules/periods/periods-helper";

/** One run's riders in stop order, as a list rather than a table so it fits a phone. The phone
 * number dials on a tap. */
export function ManifestRiders({ riders }: { riders: RouteManifest["riders"] }) {
  const t = useTranslations("transport.manifest");
  return (
    <ul aria-label={t("riders")} className="divide-y divide-border">
      {riders.map((rider, index) => {
        const { student_name: name, emergency_phone: phone } = rider;
        const section = [rider.class_name, rider.section_name].filter(Boolean).join(" ");
        return (
          // The API sends no id: two riders can share a name and a stop.
          <li key={index} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-medium break-words text-foreground">{name}</p>
              <p className="text-sm text-muted-foreground">
                {t("stop", {
                  stop: rider.stop_name,
                  time: rider.time ? toShortTime(rider.time) : EMPTY_VALUE,
                })}
              </p>
              {section && <p className="text-xs text-muted-foreground">{section}</p>}
            </div>
            {phone ? (
              <Button variant="outline" size="sm" asChild>
                <a href={`tel:${phone}`} aria-label={t("call", { name, phone })}>
                  <Phone aria-hidden="true" />
                  <span dir="ltr">{phone}</span>
                </a>
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">{t("noPhone")}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
