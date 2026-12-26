"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { RecordCard } from "@/components/record-card";
import { queryKeys } from "@/lib/query-client";
import { Services, type StaffQualificationRecord, type StaffRecordDecision } from "@/services";
import {
  STAFF_QUALIFICATIONS_RESOURCE,
  STAFF_RECORD_STATUS_VARIANT,
  STAFF_RECORDS_QUERY_MODULE,
} from "@/services/modules/staff-records/staff-records-constant";
import type { StaffRecordAccess } from "@/services/modules/staff-records/staff-records-helper";
import { RecordActionDialog } from "./record-action-dialog";
import { StaffQualificationDialog } from "./staff-qualification-dialog";
import { StaffRecordList } from "./staff-record-list";
import { useRecordDownload } from "./use-record-download";

/** `{ record: undefined }` adds one. */
type QualificationForm = { record?: StaffQualificationRecord };
type QualificationDecision = { decision: StaffRecordDecision; record: StaffQualificationRecord };

/** A staff member's qualifications: add, edit, open the certificate, verify or reject. */
export function StaffQualificationsTab({
  staffId,
  access,
}: {
  staffId: string;
  access: StaffRecordAccess["qualifications"];
}) {
  const t = useTranslations("staff.qualifications");
  const tRecords = useTranslations("staff.records");
  const tCommon = useTranslations("common");
  const [form, setForm] = useState<QualificationForm | null>(null);
  const [deciding, setDeciding] = useState<QualificationDecision | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const download = useRecordDownload(Services.staffRecords.getStaffQualificationUrl);
  const query = useQuery({
    queryKey: queryKeys.list(STAFF_RECORDS_QUERY_MODULE, STAFF_QUALIFICATIONS_RESOURCE, {
      staffId,
    }),
    queryFn: () => Services.staffRecords.fetchStaffQualifications(staffId),
  });

  // `form.record` stays as it was opened, so an edit sends only what the user changed. Its status is
  // read from the list, which may reload meanwhile.
  const editing = query.data?.find((record) => record.id === form?.record?.id) ?? form?.record;

  function facts(record: StaffQualificationRecord): string[] {
    return [
      t(`type.${record.qualification_type}`),
      record.field_of_study,
      record.institution,
      record.year_awarded === null || record.year_awarded === undefined
        ? null
        : String(record.year_awarded),
      record.grade,
    ].filter((fact): fact is string => Boolean(fact));
  }

  return (
    <>
      <StaffRecordList
        query={query}
        title={t("title")}
        empty={t("empty")}
        addLabel={t("add")}
        onAdd={
          access.canAdd
            ? () => {
                setForm({});
              }
            : undefined
        }
        headingRef={headingRef}
      >
        {(record) => {
          const title = record.title;
          const hasCertificate = Boolean(record.document_file_id);
          const canDecide = access.canVerify && record.verification_status === "pending";
          const hintId = `certificate-needed-${record.id}`;
          return (
            <RecordCard
              key={record.id}
              title={title}
              facts={facts(record)}
              status={{
                label: tRecords(`status.${record.verification_status}`),
                variant: STAFF_RECORD_STATUS_VARIANT[record.verification_status],
              }}
              hint={
                canDecide && !hasCertificate ? (
                  <p id={hintId} className="text-xs text-muted-foreground">
                    {t("certificateNeeded")}
                  </p>
                ) : null
              }
              actions={
                <>
                  {hasCertificate && (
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
                  )}
                  {access.canEdit && (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t("editFor", { title })}
                      onClick={() => {
                        setForm({ record });
                      }}
                    >
                      {tCommon("edit")}
                    </Button>
                  )}
                  {canDecide && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!hasCertificate}
                        aria-label={tRecords("verifyFor", { title })}
                        aria-describedby={hasCertificate ? undefined : hintId}
                        onClick={() => {
                          setDeciding({ decision: "verified", record });
                        }}
                      >
                        {tRecords("verify")}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={tRecords("rejectFor", { title })}
                        onClick={() => {
                          setDeciding({ decision: "rejected", record });
                        }}
                      >
                        {tRecords("reject")}
                      </Button>
                    </>
                  )}
                </>
              }
            />
          );
        }}
      </StaffRecordList>

      {form && (
        <StaffQualificationDialog
          staffId={staffId}
          record={form.record}
          isDecided={editing !== undefined && editing.verification_status !== "pending"}
          onClose={() => {
            setForm(null);
          }}
        />
      )}
      {deciding && (
        <RecordActionDialog
          title={t(`confirm.${deciding.decision}.title`, { title: deciding.record.title })}
          description={t(`confirm.${deciding.decision}.description`)}
          confirmLabel={tRecords(deciding.decision === "verified" ? "verify" : "reject")}
          doneMessage={t(`confirm.${deciding.decision}.done`)}
          isDestructive={deciding.decision === "rejected"}
          action={() =>
            Services.staffRecords.verifyStaffQualification(deciding.record, deciding.decision)
          }
          onClose={() => {
            setDeciding(null);
          }}
          headingRef={headingRef}
        />
      )}
    </>
  );
}
