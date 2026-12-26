"use client";

import { useTranslations } from "next-intl";

import type { RouteRecord } from "@/services";

/** Seats taken on the route's busiest day from today, requests included, out of its vehicle's.
 * A route with no vehicle has no limit, so only the count shows. */
export function SeatsTaken({ route }: { route: RouteRecord }) {
  const t = useTranslations("transport.routes");
  const { rider_count: taken, vehicle_capacity: capacity } = route;
  return (
    <span>
      {capacity === null ? t("ridersOnly", { taken }) : t("seatsTaken", { taken, capacity })}
    </span>
  );
}
