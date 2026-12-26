"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { todayIsoDate } from "@/lib/helpers";
import type { AssignmentRecord } from "@/services";
import { BULK_ASSIGN_MAX } from "@/services/modules/transport/assignments/assignments-constant";
import { rideToFormValues } from "@/services/modules/transport/assignments/assignments-helper";
import {
  createRideFormSchema,
  type RideFormValues,
} from "@/services/modules/transport/assignments/assignments.schema";

/** The form behind assigning a student, changing `ride`'s route, and assigning many. */
export function useRideForm(ride?: AssignmentRecord) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const schema = useMemo(
    () =>
      createRideFormSchema({
        required: tCommon("requiredField"),
        studentRequired: t("ride.studentRequired"),
        tooMany: t("ride.tooMany", { max: BULK_ASSIGN_MAX }),
        dateInvalid: t("form.dateInvalid"),
      }),
    [t, tCommon],
  );
  return useForm<RideFormValues>({
    resolver: zodResolver(schema),
    defaultValues: rideToFormValues({ today: todayIsoDate(), sessionId: "", ride }),
  });
}
