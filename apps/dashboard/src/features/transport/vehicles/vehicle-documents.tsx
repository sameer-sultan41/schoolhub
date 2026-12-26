"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@schoolhub/ui";
import { Download } from "lucide-react";

import { EMPTY_VALUE } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { downloadFile } from "@/lib/helpers";
import { Services, type VehicleDocument, type VehicleRecord } from "@/services";

/** A download button for each document the vehicle has on file. The link is signed and
 * short-lived, so it is fetched on the click. */
export function VehicleDocuments({ vehicle }: { vehicle: VehicleRecord }) {
  const t = useTranslations("transport.vehicles.documents");
  const tErrors = useTranslations("errors");
  const download = useMutation({
    mutationFn: async (document: VehicleDocument) => {
      downloadFile(await Services.vehicles.fetchVehicleDocumentUrl(vehicle.id, document));
    },
    onError: (error) => {
      toast.error(resolveErrorMessage(error, tErrors, t("downloadFailed")));
    },
  });

  const onFile: VehicleDocument[] = [];
  if (vehicle.registration_file_id) onFile.push("registration");
  if (vehicle.insurance_file_id) onFile.push("insurance");
  if (onFile.length === 0) return EMPTY_VALUE;

  return (
    <div className="flex flex-wrap gap-1">
      {onFile.map((document) => (
        <Button
          key={document}
          type="button"
          variant="ghost"
          size="sm"
          disabled={download.isPending}
          aria-label={t(`download.${document}`, { name: vehicle.registration_no })}
          onClick={() => {
            download.mutate(document);
          }}
        >
          <Download aria-hidden="true" />
          {t(document)}
        </Button>
      ))}
    </div>
  );
}
