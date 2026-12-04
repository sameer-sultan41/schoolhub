import { PreferenceMatrix } from "@/features/communication/preferences/preference-matrix";

import { ChangePasswordForm } from "./change-password-form";

/** `/portal/settings`: notification preferences and the password. Each section loads and fails
 * on its own, so a preferences load error never hides the password form. */
export function PortalSettings() {
  return (
    <div className="space-y-8">
      <PreferenceMatrix />
      <ChangePasswordForm />
    </div>
  );
}
