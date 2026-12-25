"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { LookupStandIn } from "@/features/inventory/shared/lookup-stand-in";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STOCK_CATALOG_CAMPUSES_RESOURCE } from "@/services/modules/inventory/stock-requests/stock-requests-constant";
import type { StockRequestFormValues } from "@/services/modules/inventory/stock-requests/stock-requests.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** The campuses the viewer can ask at, from the catalog's own list: a teacher reads no others. */
export function useRequestCampuses() {
  return useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_CATALOG_CAMPUSES_RESOURCE),
    queryFn: () => Services.stockRequests.fetchCatalogCampuses(),
  });
}

export interface RequestCampusFieldProps {
  form: UseFormReturn<StockRequestFormValues>;
  campuses: ReturnType<typeof useRequestCampuses>;
  onPick: () => void;
}

/** The request form's campus: chosen already when there is one, and what to do when there is none. */
export function RequestCampusField({ form, campuses, onPick }: RequestCampusFieldProps) {
  const t = useTranslations("inventory.assets");
  const tRequests = useTranslations("inventory.stockRequests");
  const { data } = campuses;
  const campusId = useWatch({ control: form.control, name: "campus_id" });

  const onlyCampusId = data?.length === 1 ? data[0]?.id : undefined;
  useEffect(() => {
    if (onlyCampusId !== undefined && form.getValues("campus_id") === "") {
      form.setValue("campus_id", onlyCampusId);
    }
  }, [form, onlyCampusId]);

  // Radix's select reports "" for a value that is set before its options are in the page, which would
  // undo the choice: the select appears only once the choice is made.
  const isChoosing = onlyCampusId !== undefined && campusId === "";
  if (data === undefined || data.length === 0 || isChoosing) {
    return (
      <LookupStandIn
        label={t("form.campus")}
        reason={data?.length === 0 ? tRequests("form.noCampus") : undefined}
        loadError={t("lookups.campus.loadError")}
        query={campuses}
      />
    );
  }
  return (
    <FormSelectField
      form={form}
      name="campus_id"
      label={t("form.campus")}
      placeholder={t("form.chooseCampus")}
      options={data}
      onPick={onPick}
    />
  );
}
