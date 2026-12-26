import { z } from "zod";

import { readVerificationCode } from "./certificate-verification-helper";

/** Any text with a code in it: only the server says whether a code is a certificate's. */
export function createVerificationSchema({ required }: { required: string }) {
  return z.object({
    code: z.string().refine((value) => readVerificationCode(value) !== "", required),
  });
}
export type VerificationFormValues = z.infer<ReturnType<typeof createVerificationSchema>>;
