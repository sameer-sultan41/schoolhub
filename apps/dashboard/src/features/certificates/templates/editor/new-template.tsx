"use client";

import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { certificateTemplatePath } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import type { CertificateTemplate } from "@/services";
import {
  CERTIFICATE_TEMPLATE_DETAIL_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";
import { TEMPLATE_CREATE } from "@/features/certificates/templates/template-permissions";
import { BackToTemplates } from "./back-to-templates";
import { EditorSkeleton } from "./editor-skeleton";
import { TemplateEditor } from "./template-editor";

/** A new template: saved as a draft, which then opens on its own page. */
export function NewTemplate() {
  const t = useTranslations("certificates.templates");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const queryClient = useQueryClient();
  const invalidateCertificates = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const userQuery = useCurrentUser();

  function openDraft(created: CertificateTemplate) {
    queryClient.setQueryData(
      queryKeys.detail(CERTIFICATES_QUERY_MODULE, CERTIFICATE_TEMPLATE_DETAIL_RESOURCE, created.id),
      created,
    );
    invalidateCertificates();
    toast.success(t("created"));
    router.push(certificateTemplatePath(created.id));
  }

  // A failed background refetch must not unmount a form being edited.
  if (userQuery.isError && !userQuery.data) {
    return (
      <LoadErrorCard
        message={tCommon("permissionsLoadFailed")}
        onRetry={() => {
          void userQuery.refetch();
        }}
      />
    );
  }
  if (!userQuery.data) return <EditorSkeleton />;
  if (!hasPermission(userQuery.data, TEMPLATE_CREATE)) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title={t("createDenied.title")}
        description={t("createDenied.description")}
        action={<BackToTemplates />}
      />
    );
  }
  return (
    <TemplateEditor
      currentUser={userQuery.data}
      editable
      onSaved={openDraft}
      renderHeader={() => (
        <div className="space-y-3">
          <BackToTemplates />
          <Toolbar>
            <ToolbarHeading title={t("newTitle")} description={t("newSummary")} />
          </Toolbar>
        </div>
      )}
    />
  );
}
