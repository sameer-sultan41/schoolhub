"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormMessage } from "@schoolhub/ui";

import { AttachmentUploader, type UploadedAttachment } from "@/components/attachment-uploader";
import { VEHICLE_DOCUMENT_PURPOSE } from "@/services/modules/files/files-constant";
import type { VehicleFormValues } from "@/services/modules/transport/vehicles/vehicles.schema";

export interface VehicleDocumentFieldProps {
  form: UseFormReturn<VehicleFormValues>;
  name: "registration_file_id" | "insurance_file_id";
  label: string;
  /** A stable setter: the dialog holds Save while a file is on its way. */
  onUploadingChange: (uploading: boolean) => void;
}

/** One document of a vehicle: the uploaded file's id goes on the form. The API gives no file name,
 * so one already on file shows under a generic name until it is replaced or removed. */
export function VehicleDocumentField({
  form,
  name,
  label,
  onUploadingChange,
}: VehicleDocumentFieldProps) {
  const t = useTranslations("transport.vehicles.documents");
  const [uploaded, setUploaded] = useState<UploadedAttachment | null>(null);

  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormControl>
            <AttachmentUploader
              purpose={VEHICLE_DOCUMENT_PURPOSE}
              label={label}
              value={
                field.value === ""
                  ? []
                  : [
                      uploaded?.id === field.value
                        ? uploaded
                        : { id: field.value, name: t("onFile") },
                    ]
              }
              onChange={([file]) => {
                setUploaded(file ?? null);
                field.onChange(file?.id ?? "");
              }}
              onUploadingChange={onUploadingChange}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
