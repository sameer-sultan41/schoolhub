"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Alert } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { withCurrentOption } from "@/features/transport/shared/with-current-option";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatMoney } from "@/lib/format-decimal";
import { queryKeys } from "@/lib/query-client";
import { Services, type AssignmentRecord, type RouteRecord } from "@/services";
import { monthlyFee, seatsLeft } from "@/services/modules/transport/assignments/assignments-helper";
import type { RideFormValues } from "@/services/modules/transport/assignments/assignments.schema";
import { ROUTE_STOPS_RESOURCE } from "@/services/modules/transport/route-stops/route-stops-constant";
import { NO_PICK, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { useActiveRoutes } from "./use-active-routes";

export interface RideFieldsProps {
  form: UseFormReturn<RideFormValues>;
  /** The ride being changed: its route stays on offer after it is switched off. */
  ride?: AssignmentRecord;
}

/** Which route, stops and first day, with the seats left on each route and what the pickup stop
 * costs a month. Shared by the one-student and bulk forms. */
export function RideFields({ form, ride }: RideFieldsProps) {
  const t = useTranslations("transport.ride");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const [routeId, pickupStopId] = useWatch({
    control: form.control,
    name: ["route_id", "pickup_stop_id"],
  });

  const routes = useActiveRoutes();
  const stops = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, ROUTE_STOPS_RESOURCE, { routeId }),
    queryFn: () => Services.routeStops.fetchRouteStops(routeId),
    enabled: routeId !== "",
  });

  const routeLabel = (route: RouteRecord) => {
    const count = seatsLeft(route);
    return count === null
      ? t("openOption", { name: route.name })
      : t("seatOption", { name: route.name, count });
  };
  const routeOptions = withCurrentOption(
    (routes.data ?? []).map((route) => ({ id: route.id, name: routeLabel(route) })),
    ride?.route_id,
    ride?.route_name ?? null,
  );
  const route = routes.data?.find((candidate) => candidate.id === routeId);
  const pickupStop = stops.data?.find((candidate) => candidate.id === pickupStopId);
  const stopOptions = stops.data ?? [];

  function feePreview(): string | null {
    if (!route || !pickupStop) return null;
    const fee = monthlyFee(route, pickupStop);
    if (!fee) return t("feeNone");
    const amount = formatMoney(locale, fee.amount);
    return fee.source === "stop" ? t("feeStop", { amount }) : t("feeRoute", { amount });
  }

  return (
    <>
      {routes.isError && (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(routes.error, tErrors, t("routesLoadError"))}
        </Alert>
      )}
      <FormSelectField
        form={form}
        name="route_id"
        label={t("route")}
        placeholder={t("route")}
        options={routeOptions}
        disabled={!routes.data}
        onPick={() => {
          form.setValue("pickup_stop_id", "");
          form.setValue("drop_stop_id", "");
        }}
      />
      {stops.isError && (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(stops.error, tErrors, t("stopsLoadError"))}
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="pickup_stop_id"
          label={t("pickupStop")}
          placeholder={t("pickupStop")}
          options={stopOptions}
          disabled={!stops.data}
          description={stops.data?.length === 0 ? t("noStops") : undefined}
        />
        <FormSelectField
          form={form}
          name="drop_stop_id"
          label={t("dropStop")}
          placeholder={t("dropStop")}
          options={stopOptions}
          emptyOption={{ value: NO_PICK, label: t("sameStop") }}
          disabled={!stops.data}
        />
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {feePreview()}
      </p>
      <FormTextField form={form} name="start_date" type="date" label={t("firstDay")} />
    </>
  );
}
