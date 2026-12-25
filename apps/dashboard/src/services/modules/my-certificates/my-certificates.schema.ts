import { z } from "zod";

import { blankRequiredFields } from "@/services/modules/certificate-documents/certificate-documents-helper";
import { certificateTypedValuesSchema } from "@/services/modules/certificate-documents/certificate-documents.schema";
import { requestedFields } from "./my-certificates-helper";
import type { MyCertificateOption } from "./my-certificates-type";

/** A family's request, with the API's field names. `options` are those on offer: the chosen one
 * decides which values are needed. */
export function createMyCertificateRequestSchema(
  { required }: { required: string },
  options: readonly MyCertificateOption[],
) {
  return certificateTypedValuesSchema
    .extend({ template_id: z.string().min(1, required) })
    .superRefine((values, context) => {
      const option = options.find(({ id }) => id === values.template_id);
      for (const name of blankRequiredFields(requestedFields(option), values)) {
        context.addIssue({ code: "custom", path: name.split("."), message: required });
      }
    });
}
export type MyCertificateRequestValues = z.infer<
  ReturnType<typeof createMyCertificateRequestSchema>
>;
