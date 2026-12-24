"use client";

import { ApiError } from "@schoolhub/api-client";
import { useEffect, useState } from "react";
import { clearApplicationToken, readApplicationToken } from "@/lib/application-token";
import type { AdmissionsApi, PublicApplicationStatus } from "@/lib/public-api";
import type { Answers } from "./answers";

const NOT_FOUND = 404;

/** What a stored draft puts back into the form. */
export interface RestoredDraft {
  campaignId: string;
  values: Record<string, string>;
  answers: Answers;
}

function toRestored(draft: PublicApplicationStatus): RestoredDraft {
  const saved = draft.form_data;
  const answers: Answers =
    saved && typeof saved === "object"
      ? Object.fromEntries(
          Object.entries(saved).map(([key, value]) => [
            key,
            typeof value === "boolean" ? value : String(value),
          ]),
        )
      : {};
  return {
    campaignId: draft.campaign.id,
    values: {
      applicant_name: draft.applicant_name,
      applicant_dob: draft.applicant_dob,
      applicant_gender: draft.applicant_gender,
      class_id: draft.class.id,
      guardian_name: draft.guardian_name,
      guardian_phone: draft.guardian_phone,
      guardian_email: draft.guardian_email,
    },
    answers,
  };
}

/**
 * The applicant's draft for this tab (D5): once `ready`, reads the stored session token and
 * restores the draft through the API. A token the API refuses (404) or one whose application is no
 * longer a draft is cleared and the form starts blank. Returns the live token and its setter; the form
 * sets it when it saves a first draft.
 */
export function useApplicationDraft({
  api,
  tenantSlug,
  ready,
  onRestore,
}: {
  api: () => AdmissionsApi;
  tenantSlug: string;
  ready: boolean;
  /**
   * Returns false to refuse the draft (its campaign has closed); the token is then cleared.
   * Must be stable (a `useCallback`), or the draft is read again on every render.
   */
  onRestore: (draft: RestoredDraft) => boolean;
}) {
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    const stored = readApplicationToken(tenantSlug);
    if (!stored) return;
    const gate = { cancelled: false };
    const stopped = () => gate.cancelled;
    async function restore(draftToken: string) {
      try {
        const draft = await api().getApplication(draftToken);
        if (stopped()) return;
        if (draft.status !== "draft") {
          // Submitted from this tab or another: nothing left to edit.
          clearApplicationToken(tenantSlug);
          return;
        }
        if (!onRestore(toRestored(draft))) {
          clearApplicationToken(tenantSlug);
          return;
        }
        setToken(draftToken);
      } catch (error) {
        // Only the API's "no such application" ends the token; a throttle or a dropped
        // connection leaves it for the next visit.
        if (error instanceof ApiError && error.status === NOT_FOUND) {
          clearApplicationToken(tenantSlug);
        }
      }
    }
    void restore(stored);
    return () => {
      gate.cancelled = true;
    };
  }, [api, onRestore, ready, tenantSlug]);

  return [token, setToken] as const;
}
