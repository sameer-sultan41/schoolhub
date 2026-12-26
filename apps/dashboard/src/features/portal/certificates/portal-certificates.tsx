"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { ChildGate } from "@/features/portal/shell/child-gate";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { CertificateList } from "./certificate-list";
import { RequestCertificateDialog } from "./request-certificate-dialog";

/** One child's certificates: what was asked for and issued, and a new request. */
export function PortalCertificates() {
  return (
    <ChildGate>
      {(child) => <ChildCertificates key={child.student.id} studentId={child.student.id} />}
    </ChildGate>
  );
}

function ChildCertificates({ studentId }: { studentId: string }) {
  const t = useTranslations("portal.certificates");
  const { data: user } = useCurrentUser();
  const [isRequesting, setIsRequesting] = useState(false);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-xl font-semibold text-foreground">{t("title")}</h1>
        {hasPermission(user, "certificates.certificate.request") && (
          <Button
            onClick={() => {
              setIsRequesting(true);
            }}
          >
            <Plus aria-hidden="true" />
            {t("request.open")}
          </Button>
        )}
      </div>
      <CertificateList studentId={studentId} />
      {isRequesting && (
        <RequestCertificateDialog
          studentId={studentId}
          onClose={() => {
            setIsRequesting(false);
          }}
        />
      )}
    </section>
  );
}
