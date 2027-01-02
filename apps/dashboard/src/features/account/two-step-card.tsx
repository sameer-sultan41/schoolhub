"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { AuthenticatedUser } from "@schoolhub/types";
import { Button, Card, CardContent } from "@schoolhub/ui";

import { MfaEnrollSteps } from "@/features/auth/mfa-enroll-steps";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useIsImpersonating } from "@/hooks/use-is-impersonating";
import { queryKeys } from "@/lib/query-client";
import { TurnOffTwoStepDialog } from "./turn-off-two-step-dialog";

/**
 * A staff member's own two-step sign-in on `/account`: on or off, and the way to change it
 * (ADR-0085). Hidden under impersonation, where the API refuses it and the password form's notice
 * already says that neither can be changed.
 */
export function TwoStepCard() {
  const t = useTranslations("account.twoStep");
  const queryClient = useQueryClient();
  const { data: user } = useCurrentUser();
  const isImpersonating = useIsImpersonating();
  // Held above the on/off branch: the current user can reload as enabled while the recovery codes,
  // shown once, are still on screen.
  const [isSettingUp, setIsSettingUp] = useState(false);
  const [isTurningOff, setIsTurningOff] = useState(false);
  // The button that opened the steps went with them: focus the one that takes its place.
  const [focusButton, setFocusButton] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  if (isImpersonating) return null;

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: queryKeys.currentUser() });
  }

  function showAs(isOn: boolean) {
    queryClient.setQueryData<AuthenticatedUser>(
      queryKeys.currentUser(),
      (current) => current && { ...current, mfa_enabled: isOn },
    );
    refresh();
    toast.success(t(isOn ? "turnedOn" : "turnedOff"));
  }

  function closeSteps() {
    setIsSettingUp(false);
    setFocusButton(true);
  }

  if (isSettingUp) {
    return (
      <Card>
        <CardContent>
          <div className="max-w-sm">
            <MfaEnrollSteps
              headingAs="h2"
              onCancel={() => {
                // Starting can be refused because it is already on, turned on from another tab.
                refresh();
                closeSteps();
              }}
              onFinished={() => {
                showAs(true);
                closeSteps();
              }}
            />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!user) return null;

  const isOn = user.mfa_enabled === true;
  return (
    <Card>
      <CardContent className="space-y-4">
        <h2 className="font-heading text-base font-semibold text-foreground">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(isOn ? "onDescription" : "offDescription")}
        </p>
        <Button
          ref={buttonRef}
          variant={isOn ? "outline" : "primary"}
          autoFocus={focusButton}
          aria-label={`${t(isOn ? "turnOff" : "turnOn")} — ${t("title")}`}
          onClick={() => {
            if (isOn) setIsTurningOff(true);
            else setIsSettingUp(true);
          }}
        >
          {t(isOn ? "turnOff" : "turnOn")}
        </Button>
        {isTurningOff && (
          <TurnOffTwoStepDialog
            onTurnedOff={() => {
              showAs(false);
            }}
            onAlreadyOff={refresh}
            onClose={() => {
              setIsTurningOff(false);
            }}
            onCloseFocus={() => {
              buttonRef.current?.focus();
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}
