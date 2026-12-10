"use client";

import type { AdmissionCampaignRecord } from "@/services";

export interface CampaignFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The campaign to edit; omitted to add one. */
  record?: AdmissionCampaignRecord;
}

/** Not built yet: the failing tests land first (TDD on CI). */
export function CampaignFormDialog(_props: CampaignFormDialogProps) {
  return null;
}
