import { z } from "zod";

import { Regex } from "@/lib/regex";
import { isBlankOrDate } from "@/services/shared/transport";
import {
  VEHICLE_CAPACITY_MAX,
  VEHICLE_MAKE_MODEL_MAX,
  VEHICLE_OWNERSHIPS,
  VEHICLE_REGISTRATION_MAX,
  VEHICLE_TYPES,
} from "./vehicles-constant";
import type { VehicleOwnership, VehicleType } from "./vehicles-type";

/** The messages the vehicle form shows, by the form's own keys. */
export type VehicleFormMessages = Record<"required" | "capacityInvalid" | "dateInvalid", string>;

/** The vehicle form, with the API's field names. A blank campus shares the vehicle. */
export function createVehicleFormSchema(messages: VehicleFormMessages) {
  const optionalDate = z.string().refine(isBlankOrDate, messages.dateInvalid);
  return z.object({
    registration_no: z.string().trim().min(1, messages.required).max(VEHICLE_REGISTRATION_MAX),
    vehicle_type: z.enum(VEHICLE_TYPES as [VehicleType, ...VehicleType[]]),
    make_model: z.string().trim().max(VEHICLE_MAKE_MODEL_MAX),
    capacity: z
      .string()
      .trim()
      .refine(
        (value) => Regex.POSITIVE_INTEGER.test(value) && Number(value) <= VEHICLE_CAPACITY_MAX,
        messages.capacityInvalid,
      ),
    campus_id: z.string(),
    ownership: z.enum(VEHICLE_OWNERSHIPS as [VehicleOwnership, ...VehicleOwnership[]]),
    insurance_expiry: optionalDate,
    fitness_expiry: optionalDate,
    registration_file_id: z.string(),
    insurance_file_id: z.string(),
  });
}

export type VehicleFormValues = z.infer<ReturnType<typeof createVehicleFormSchema>>;
