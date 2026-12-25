"use client";

import { useState, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardHeading, CardTitle } from "@schoolhub/ui";

import {
  MEMBER_STATUS_LABEL_KEY,
  MEMBER_STATUS_VARIANT,
} from "@/features/library/shared/circulation-labels";
import { EnumBadge } from "@/features/library/shared/enum-badge";
import { NameWithNumber } from "@/features/library/shared/name-with-number";
import { formatDate } from "@/lib/helpers";
import type { BookIssueRecord, LibraryMemberRecord } from "@/services";
import { DeskFound } from "./desk-found";
import { DeskResult } from "./desk-result";
import { IssueCopyForm } from "./issue-copy-form";
import { MemberScanForm } from "./member-scan-form";

export interface IssueCardProps {
  /** How many returns were sent from the card beside this one. */
  returnsSentRef: RefObject<number>;
}

/** Issue: scan the member once, then each of their books. The member stays until "Next member". */
export function IssueCard({ returnsSentRef }: IssueCardProps) {
  const t = useTranslations("library");
  const locale = useLocale();
  const [member, setMember] = useState<LibraryMemberRecord | null>(null);
  const [lastLoan, setLastLoan] = useState<BookIssueRecord | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardHeading>
          <CardTitle>{t("desk.issue.title")}</CardTitle>
        </CardHeading>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <DeskFound>
            {member && (
              <div className="flex flex-wrap items-center gap-2.5">
                <NameWithNumber name={member.member_name} number={member.member_no} />
                {member.status && (
                  <EnumBadge
                    value={member.status}
                    labels={MEMBER_STATUS_LABEL_KEY}
                    variants={MEMBER_STATUS_VARIANT}
                  />
                )}
              </div>
            )}
          </DeskFound>
          {member === null ? (
            <MemberScanForm onFound={setMember} />
          ) : (
            <IssueCopyForm
              member={member}
              returnsSentRef={returnsSentRef}
              onIssued={setLastLoan}
              onNextMember={() => {
                setMember(null);
                setLastLoan(null);
              }}
            />
          )}
        </div>
        <DeskResult title={lastLoan?.book_title}>
          {lastLoan &&
            t("desk.issue.done", {
              number: lastLoan.accession_no,
              due: formatDate(lastLoan.due_on, locale),
            })}
        </DeskResult>
      </CardContent>
    </Card>
  );
}
