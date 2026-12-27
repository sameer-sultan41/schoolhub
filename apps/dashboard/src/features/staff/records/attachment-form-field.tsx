"use client";

import { useState } from "react";
import type { FieldValues, Path, PathValue, UseFormReturn } from "react-hook-form";
import { FormControl, FormDescription, FormField, FormItem, FormMessage } from "@schoolhub/ui";

import { AttachmentUploader, type UploadedAttachment } from "@/components/attachment-uploader";

export interface AttachmentFormFieldProps<TValues extends FieldValues> {
  form: UseFormReturn<TValues>;
  /** A string field: the uploaded file's id, or `""` for none. */
  name: Path<TValues>;
  purpose: string;
  label: string;
  description: string;
  /** The file the record already has. */
  initial?: UploadedAttachment;
  onUploadingChange: (uploading: boolean) => void;
}

/** One file as a form field. It uploads as soon as it is picked, and stays picked when the save
 * fails, so a retry does not upload it again. */
export function AttachmentFormField<TValues extends FieldValues>({
  form,
  name,
  purpose,
  label,
  description,
  initial,
  onUploadingChange,
}: AttachmentFormFieldProps<TValues>) {
  const [attachment, setAttachment] = useState<UploadedAttachment[]>(initial ? [initial] : []);

  return (
    <FormField
      control={form.control}
      name={name}
      render={() => (
        <FormItem>
          <FormControl>
            <AttachmentUploader
              purpose={purpose}
              label={label}
              value={attachment}
              onChange={(next) => {
                setAttachment(next);
                form.setValue(name, (next[0]?.id ?? "") as PathValue<TValues, Path<TValues>>, {
                  shouldDirty: true,
                  shouldValidate: form.formState.isSubmitted,
                });
              }}
              onUploadingChange={onUploadingChange}
            />
          </FormControl>
          <FormDescription>{description}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
