import { ApiError, type ApiClient } from "@schoolhub/api-client";
import { E2E_MFA_OWNER_EMPLOYEE_NUMBER } from "@/lib/seed-constants";

/** Turns the seeded owner's second factor off through the real `:reset-mfa`, for an earlier
 * attempt that stopped with it on. Already off is a 409 `mfa_not_enabled`. */
export async function clearSeededOwnerTwoStep(admin: ApiClient): Promise<void> {
  const listed = await admin.get<{ id: string }[]>("/staff", {
    query: { search: E2E_MFA_OWNER_EMPLOYEE_NUMBER },
  });
  const [owner] = listed.data;
  if (!owner) throw new Error("the two-step owner is missing — run manage.py seed_e2e_data");
  try {
    await admin.post(`/staff/${owner.id}:reset-mfa`);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "mfa_not_enabled") throw error;
  }
}
