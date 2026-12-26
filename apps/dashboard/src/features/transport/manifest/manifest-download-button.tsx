"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@schoolhub/ui";
import { Download } from "lucide-react";

import { ROUTE_SHIFT_KEYS } from "@/features/transport/shared/transport-labels";
import { resolveErrorMessage } from "@/lib/error-message";
import { saveBlob } from "@/lib/helpers";
import { Services, type RouteRecord, type TripShift } from "@/services";

export interface ManifestDownloadButtonProps {
  route: Pick<RouteRecord, "id" | "name">;
  shift: TripShift;
}

/** Saves today's rider list of one run as a PDF to print. */
export function ManifestDownloadButton({ route, shift }: ManifestDownloadButtonProps) {
  const t = useTranslations("transport");
  const tErrors = useTranslations("errors");
  const shiftName = t(ROUTE_SHIFT_KEYS[shift]);
  const { mutate, isPending } = useMutation({
    mutationFn: () => Services.transportRoutes.downloadManifest(route.id, shift),
    onSuccess: (file) => {
      saveBlob(file, `${route.name}-${shift}.pdf`);
    },
    onError: (error: unknown) => {
      toast.error(resolveErrorMessage(error, tErrors, t("manifest.downloadFailed")));
    },
  });

  return (
    <Button
      variant="outline"
      disabled={isPending}
      onClick={() => {
        mutate();
      }}
    >
      <Download aria-hidden="true" />
      {isPending ? t("manifest.downloading") : t("manifest.download", { shift: shiftName })}
    </Button>
  );
}
