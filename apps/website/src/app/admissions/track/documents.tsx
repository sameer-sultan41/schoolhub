"use client";

import { ApiError } from "@schoolhub/api-client";
import { MAX_UPLOADS_PER_TYPE } from "@schoolhub/types";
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

interface Row {
  key: string;
  type: string;
  label: string;
  status: string | null;
  uploadable: boolean;
}

/** Each `other` document is its own thing: one row apiece, plus a slot while the cap allows. */
function otherRows(application: PublicApplicationStatus): Row[] {
  const documents = application.documents.filter((doc) => doc.document_type === OTHER_TYPE);
  const rows: Row[] = documents.map((doc) => ({
    key: doc.id,
    type: OTHER_TYPE,
    label: doc.title || typeLabel(OTHER_TYPE),
    status: statusText(doc),
    uploadable: false,
  }));
  // A rejected document does not count against the cap (the API's `assert_upload_room`).
  const counted = documents.filter((doc) => doc.verification_status !== "rejected").length;
  const uploadable = application.can_upload && counted < MAX_UPLOADS_PER_TYPE;
  if (uploadable || documents.length === 0) {
    rows.push({
      key: OTHER_TYPE,
      type: OTHER_TYPE,
      label: typeLabel(OTHER_TYPE),
      status: documents.length === 0 ? statusText(undefined) : null,
      uploadable,
    });
  }
  return rows;
}

function checklistRows(application: PublicApplicationStatus): Row[] {
  const uploaded = latestByType(application.documents);
  const types = [...new Set([...application.required_documents, ...uploaded.keys()])];
  return types.flatMap((type) => {
    if (type === OTHER_TYPE) return otherRows(application);
    const doc = uploaded.get(type);
    return {
      key: type,
      type,
      label: typeLabel(type),
      status: statusText(doc),
      uploadable: application.can_upload && (!doc || doc.verification_status === "rejected"),
    };
  });
}

/**
 * What storage returns is deliberately unreadable (a no-cors POST gives an opaque response), so
 * the upload is judged by the API's own `:confirm`, which checks the object is really there.
 */
async function uploadFile(
  api: AdmissionsApi,
  token: string,
  upload: { type: string; title: string; file: File },
) {
  const { type, title, file } = upload;
  const presigned = await api.presignDocument(token, {
    document_type: type as DocumentType,
    title,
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

const FIRST_CLIENT_ERROR = 400;
const FIRST_SERVER_ERROR = 500;
const OTHER_TYPE = "other";
const TITLE_MAX = 160;

/** The API's own words for a refusal (file type, size, a cap); a generic line for anything else. */
function failureText(error: unknown): string {
  if (
    !(error instanceof ApiError) ||
    error.status < FIRST_CLIENT_ERROR ||
    error.status >= FIRST_SERVER_ERROR
  ) {
    return copy.uploadFailed;
  }
  const reasons = Object.values(error.fieldErrors());
  return copy.uploadRefused(reasons.length > 0 ? reasons.join(" ") : error.message);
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
  const [problem, setProblem] = useState<string | null>(null);
  const [otherName, setOtherName] = useState("");
  const rows = checklistRows(application);
  if (rows.length === 0) return null;

  async function onPick(type: string, file: File | undefined) {
    if (!file) return;
    const title = type === OTHER_TYPE ? otherName.trim() : "";
    if (type === OTHER_TYPE && !title) {
      setProblem(copy.titleRequired);
      return;
    }
    setBusy(type);
    setProblem(null);
    try {
      await uploadFile(api, token, { type, title, file });
      if (type === OTHER_TYPE) setOtherName("");
      await onChanged();
    } catch (error) {
      setProblem(failureText(error));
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
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div>
              <p className="font-medium text-foreground">{row.label}</p>
              {row.status ? <p className="text-sm text-muted-foreground">{row.status}</p> : null}
            </div>
            {row.uploadable ? (
              <div className="flex flex-wrap items-center gap-2">
                {row.type === OTHER_TYPE ? (
                  <Input
                    className="max-w-64"
                    aria-label={copy.otherTitle}
                    placeholder={copy.otherTitle}
                    maxLength={TITLE_MAX}
                    value={otherName}
                    onChange={(event) => {
                      setOtherName(event.target.value);
                    }}
                  />
                ) : null}
                <Input
                  type="file"
                  className="max-w-64"
                  aria-label={copy.upload(typeLabel(row.type))}
                  disabled={busy !== null}
                  onChange={(event) => {
                    void onPick(row.type, event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </div>
            ) : null}
            {/* A listed `other` document is keyed by id, so only its slot shows the upload. */}
            {busy === row.key ? (
              <p className="text-sm text-muted-foreground">{copy.uploading}</p>
            ) : null}
          </li>
        ))}
      </ul>
      {problem ? (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
