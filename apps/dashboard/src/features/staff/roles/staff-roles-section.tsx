"use client";

import { useRef, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, Button, Skeleton } from "@schoolhub/ui";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { ApiError, Services, type StaffRole } from "@/services";
import { STAFF_EXITED_STATUSES } from "@/services/modules/staff/staff-constant";
import type { StaffDetailRecord } from "@/services/modules/staff/staff-type";
import { STAFF_ROLES_PERMISSION } from "@/services/modules/staff-roles/staff-roles-constant";
import {
  differingLoginEmail,
  roleRefusal,
} from "@/services/modules/staff-roles/staff-roles-helper";
import { StaffRoleDialog } from "./staff-role-dialog";
import { useHeldRoles, useRefreshRoles, type RoleHolder } from "./use-staff-roles";

/** What a staff member's account may do, for someone who manages staff. Someone with no account,
 * or who has left, has no roles to manage. */
export function StaffRolesSection({ staff, name }: { staff: StaffDetailRecord; name: string }) {
  const { data: currentUser } = useCurrentUser();
  if (!hasPermission(currentUser, STAFF_ROLES_PERMISSION)) return null;
  if (staff.user_id === null || STAFF_EXITED_STATUSES.includes(staff.employment_status)) {
    return null;
  }
  return (
    <HeldRoles
      holder={{ staffId: staff.id, userId: staff.user_id }}
      name={name}
      loginEmail={differingLoginEmail(staff)}
    />
  );
}

/** `null` closed; `{ held: null }` gives a new role. */
type RoleDialogState = { held: StaffRole | null } | null;

function HeldRoles({
  holder,
  name,
  loginEmail,
}: {
  holder: RoleHolder;
  name: string;
  loginEmail: string | null;
}) {
  const t = useTranslations("staff.roles");
  const tCommon = useTranslations("common");
  const held = useHeldRoles(holder.staffId);
  const [dialog, setDialog] = useState<RoleDialogState>(null);
  const [removing, setRemoving] = useState<StaffRole | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const removeButtonRef = useRef<HTMLButtonElement | null>(null);

  return (
    <section className="flex flex-col gap-2" aria-label={t("title")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{t("title")}</h3>
        <Button
          ref={addButtonRef}
          variant="outline"
          size="sm"
          onClick={() => {
            setDialog({ held: null });
          }}
        >
          <Plus aria-hidden="true" /> {t("add")}
        </Button>
      </div>

      {loginEmail && <Alert variant="warning">{t("signsInAs", { email: loginEmail })}</Alert>}
      {held.isPending && <Skeleton className="h-8 w-full" />}
      {held.isError && !held.data && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-destructive">{t("loadError")}</p>
          <Button variant="outline" size="sm" onClick={() => void held.refetch()}>
            {tCommon("retry")}
          </Button>
        </div>
      )}
      {held.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
      {held.data && held.data.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {held.data.map((role) => (
            <li key={role.id} className="flex items-center justify-between gap-2 py-2">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-foreground">
                  {role.role_name}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {role.campus_name ?? t(`scope.${role.scope}`)}
                </span>
              </div>
              {role.can_manage && (
                <div className="flex shrink-0 gap-1">
                  {/* The form has no `own`, a portal scope, to start from. */}
                  {role.scope !== "own" && (
                    <Button
                      variant="ghost"
                      mode="icon"
                      size="sm"
                      aria-label={t("changeFor", { role: role.role_name })}
                      onClick={() => {
                        setDialog({ held: role });
                      }}
                    >
                      <Pencil />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    mode="icon"
                    size="sm"
                    aria-label={t("removeFor", { role: role.role_name })}
                    onClick={(event) => {
                      removeButtonRef.current = event.currentTarget;
                      setRemoving(role);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {dialog && (
        <StaffRoleDialog
          holder={holder}
          name={name}
          loginEmail={loginEmail}
          held={dialog.held}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {removing && (
        <RemoveRoleDialog
          holder={holder}
          name={name}
          role={removing}
          onCloseFocus={(isRemoved) => {
            // The button that opened this goes with its role, whoever removed it.
            const opener = removeButtonRef.current;
            (isRemoved || !opener?.isConnected ? addButtonRef.current : opener)?.focus();
          }}
          onClose={() => {
            setRemoving(null);
          }}
        />
      )}
    </section>
  );
}

function RemoveRoleDialog({
  holder,
  name,
  role,
  onClose,
  onCloseFocus,
}: {
  holder: RoleHolder;
  name: string;
  role: StaffRole;
  onCloseFocus: (isRemoved: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations("staff.roles");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const refresh = useRefreshRoles(holder);
  const isRemovedRef = useRef(false);
  const mutation = useMutation({
    mutationFn: () => Services.staffRoles.removeStaffRole(holder.staffId, role.id),
    // The dialog can't be closed while this runs, so offline it must fail rather than wait.
    networkMode: "always",
    onSuccess: () => {
      isRemovedRef.current = true;
      toast.success(t("removed", { name }));
      onClose();
    },
    onSettled: refresh,
  });

  function describe(error: Error): string {
    const refusal = error instanceof ApiError ? roleRefusal(error.code) : null;
    return refusal
      ? tErrors(refusal)
      : resolveErrorMessage(error, tErrors, tCommon("submitFailed"), NON_FIELD);
  }

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onClose}
      title={t("removeTitle", { role: role.role_name })}
      description={t("removeDescription", { name })}
      confirmLabel={t("remove")}
      variant="destructive"
      isPending={mutation.isPending}
      onConfirm={() => {
        mutation.mutate();
      }}
      onCloseFocus={() => {
        onCloseFocus(isRemovedRef.current);
      }}
      error={mutation.error ? describe(mutation.error) : undefined}
    />
  );
}
