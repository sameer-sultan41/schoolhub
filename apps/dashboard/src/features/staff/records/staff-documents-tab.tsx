"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { RecordCard } from "@/components/record-card";
import { formatDate, humanizeSnakeCase } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type StaffDocumentRecord } from "@/services";
import {
  STAFF_DOCUMENTS_RESOURCE,
  STAFF_RECORD_STATUS_VARIANT,
  STAFF_RECORDS_QUERY_MODULE,
} from "@/services/modules/staff-records/staff-records-constant";
import {
  isBuiltInDocumentType,
  type StaffRecordAccess,
} from "@/services/modules/staff-records/staff-records-helper";
import { RecordActionDialog } from "./record-action-dialog";
import { StaffDocumentDialog } from "./staff-document-dialog";
import { StaffRecordList } from "./staff-record-list";
import { useRecordDownload } from "./use-record-download";

type DocumentStep = { kind: "verified" | "rejected" | "delete"; record: StaffDocumentRecord };

/** A staff member's documents: upload, download, verify or reject once, delete. */
export function StaffDocumentsTab({
  staffId,
  access,
}: {
  staffId: string;
  access: StaffRecordAccess["documents"];
}) {
  const t = useTranslations("staff.documents");
  const tRecords = useTranslations("staff.records");
  const locale = useLocale();
  const [isAdding, setIsAdding] = useState(false);
  const [step, setStep] = useState<DocumentStep | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const download = useRecordDownload(Services.staffRecords.getStaffDocumentUrl);
  const query = useQuery({
    queryKey: queryKeys.list(STAFF_RECORDS_QUERY_MODULE, STAFF_DOCUMENTS_RESOURCE, { staffId }),
    queryFn: () => Services.staffRecords.fetchStaffDocuments(staffId),
  });

  function facts(record: StaffDocumentRecord): string[] {
    const type = record.document_type;
    return [
      isBuiltInDocumentType(type) ? t(`type.${type}`) : humanizeSnakeCase(type),
      ...(record.expires_at
        ? [t("expiresOn", { date: formatDate(record.expires_at, locale) })]
        : []),
    ];
  }

  return (
    <>
      <StaffRecordList
        query={query}
        title={t("title")}
        empty={t("empty")}
        addLabel={t("upload")}
        onAdd={
          access.canAdd
            ? () => {
                setIsAdding(true);
              }
            : undefined
        }
        headingRef={headingRef}
      >
        {(record) => {
          const title = record.title;
          const stepButton = (kind: DocumentStep["kind"], label: string, name: string) => (
            <Button
              variant="outline"
              size="sm"
              aria-label={name}
              onClick={() => {
                setStep({ kind, record });
              }}
            >
              {label}
            </Button>
          );
          return (
            <RecordCard
              key={record.id}
              title={title}
              facts={facts(record)}
              notes={record.notes}
              status={{
                label: tRecords(`status.${record.verification_status}`),
                variant: STAFF_RECORD_STATUS_VARIANT[record.verification_status],
              }}
              actions={
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={download.isPending}
                    aria-label={tRecords("downloadFor", { title })}
                    onClick={() => {
                      download.mutate({ id: record.id, title });
                    }}
                  >
                    {tRecords("download")}
                  </Button>
                  {access.canVerify && record.verification_status === "pending" && (
                    <>
                      {stepButton("verified", tRecords("verify"), tRecords("verifyFor", { title }))}
                      {stepButton("rejected", tRecords("reject"), tRecords("rejectFor", { title }))}
                    </>
                  )}
                  {access.canDelete && stepButton("delete", t("delete"), t("deleteFor", { title }))}
                </>
              }
            />
          );
        }}
      </StaffRecordList>

      {isAdding && (
        <StaffDocumentDialog
          staffId={staffId}
          onClose={() => {
            setIsAdding(false);
          }}
        />
      )}
      {step && (
        <RecordActionDialog
          title={t(`confirm.${step.kind}.title`, { title: step.record.title })}
          description={t(`confirm.${step.kind}.description`)}
          confirmLabel={
            step.kind === "delete"
              ? t("delete")
              : tRecords(step.kind === "verified" ? "verify" : "reject")
          }
          doneMessage={t(`confirm.${step.kind}.done`)}
          isDestructive={step.kind !== "verified"}
          action={() =>
            step.kind === "delete"
              ? Services.staffRecords.deleteStaffDocument(step.record.id)
              : Services.staffRecords.verifyStaffDocument(step.record.id, step.kind)
          }
          onClose={() => {
            setStep(null);
          }}
          headingRef={headingRef}
        />
      )}
    </>
  );
}
