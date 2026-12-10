"use client";

import type { AdmissionCampaignRecord } from "@/services";

export interface CloneCampaignDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: AdmissionCampaignRecord;
}

/** Not built yet: the failing tests land first (TDD on CI). */
export function CloneCampaignDialog(_props: CloneCampaignDialogProps) {
  return null;
}
