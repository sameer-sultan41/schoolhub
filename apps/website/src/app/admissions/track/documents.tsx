"use client";

import { Alert, AlertDescription, Input } from "@schoolhub/ui";
import { useState } from "react";
import type { AdmissionsApi, PublicApplicationStatus } from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";

const copy = COPY.admissions.track;
type DocumentType = keyof typeof copy.documentTypes;
type Doc = PublicApplicationStatus["documents"][number];

function typeLabel(type: string): string {
  return type in copy.documentTypes ? copy.documentTypes[type as DocumentType] : type;
}

/** The newest upload of each type wins: a re-upload after a rejection replaces the old row. */
function latestByType(documents: readonly Doc[]): Map<string, Doc> {
  const byType = new Map<string, Doc>();
  for (const doc of documents) byType.set(doc.document_type, doc);
  return byType;
}

function statusText(doc: Doc | undefined): string {
  if (!doc) return copy.documentStatus.missing;
  if (doc.verification_status === "rejected") {
    return copy.documentStatus.rejected(doc.rejection_reason);
  }
  return copy.documentStatus[doc.verification_status];
}

/**
 * What storage returns is deliberately unreadable (a no-cors POST gives an opaque response), so
 * the upload is judged by the API's own `:confirm`, which checks the object is really there.
 */
async function uploadFile(api: AdmissionsApi, token: string, type: string, file: File) {
  const presigned = await api.presignDocument(token, {
    document_type: type as DocumentType,
    title: "",
    original_name: file.name,
    mime_type: file.type || "application/octet-stream",
    size_bytes: file.size,
  });
  const form = new FormData();
  for (const [name, value] of Object.entries(presigned.upload.fields)) form.append(name, value);
  // S3 ignores every part after the file, so it must be last.
  form.append("file", file);
  // No headers: the applicant token and tenant slug must never reach storage. `no-cors` because
  // the bucket sends no CORS headers; the response is opaque and unread.
  await fetch(presigned.upload.url, { method: "POST", body: form, mode: "no-cors" });
  await api.confirmDocument(token, presigned.upload_id);
}

/** The document checklist, with an upload for each document that is missing or was rejected. */
export function Documents({
  application,
  token,
  api,
  onChanged,
}: {
  application: PublicApplicationStatus;
  token: string;
  api: AdmissionsApi;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const uploaded = latestByType(application.documents);
  const types = [...new Set([...application.required_documents, ...uploaded.keys()])];
  if (types.length === 0) return null;

  async function onPick(type: string, file: File | undefined) {
    if (!file) return;
    setBusy(type);
    setFailed(false);
    try {
      await uploadFile(api, token, type, file);
      await onChanged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3">
      <h2 className="font-heading text-lg font-semibold text-foreground">
        {copy.documentsHeading}
      </h2>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {types.map((type) => {
          const doc = uploaded.get(type);
          const canUpload = !doc || doc.verification_status === "rejected";
          return (
            <li key={type} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div>
                <p className="font-medium text-foreground">{typeLabel(type)}</p>
                <p className="text-sm text-muted-foreground">{statusText(doc)}</p>
              </div>
              {canUpload ? (
                <Input
                  type="file"
                  className="max-w-64"
                  aria-label={copy.upload(typeLabel(type))}
                  disabled={busy !== null}
                  onChange={(event) => {
                    void onPick(type, event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              ) : null}
              {busy === type ? (
                <p className="text-sm text-muted-foreground">{copy.uploading}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {failed ? (
        <Alert variant="destructive">
          <AlertDescription>{copy.uploadFailed}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
