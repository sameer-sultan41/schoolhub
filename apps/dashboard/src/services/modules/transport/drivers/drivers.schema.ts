import { z } from "zod";

import { isBlankOrDate } from "@/services/shared/transport";
import {
  DRIVER_LICENCE_MAX,
  TRANSPORT_ACTIVE_STATUSES,
  TRANSPORT_ROLE_DRIVER,
  TRANSPORT_ROLES,
} from "./drivers-constant";
import type { TransportActiveStatus, TransportRole } from "./drivers-type";

/** The messages the driver form shows, by the form's own keys. */
export type DriverFormMessages = Record<
  "staffRequired" | "licenceRequired" | "dateInvalid",
  string
>;

/** The transport record form, with the API's field names. A driver needs a licence number and
 * its expiry; the other roles need neither. */
export function createDriverFormSchema(messages: DriverFormMessages) {
  const optionalDate = z.string().refine(isBlankOrDate, messages.dateInvalid);
  return z
    .object({
      staff_id: z.string().min(1, messages.staffRequired),
      transport_role: z.enum(TRANSPORT_ROLES as [TransportRole, ...TransportRole[]]),
      license_no: z.string().trim().max(DRIVER_LICENCE_MAX),
      license_type: z.string().trim().max(DRIVER_LICENCE_MAX),
      license_expiry: optionalDate,
      verification_date: optionalDate,
      status: z.enum(
        TRANSPORT_ACTIVE_STATUSES as [TransportActiveStatus, ...TransportActiveStatus[]],
      ),
    })
    .superRefine((values, ctx) => {
      if (values.transport_role !== TRANSPORT_ROLE_DRIVER) return;
      for (const field of ["license_no", "license_expiry"] as const) {
        if (values[field] === "") {
          ctx.addIssue({ code: "custom", path: [field], message: messages.licenceRequired });
        }
      }
    });
}

export type DriverFormValues = z.infer<ReturnType<typeof createDriverFormSchema>>;
