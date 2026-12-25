"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { FileQuestion } from "lucide-react";
import { toast } from "sonner";

import { LoadErrorCard } from "@/components/load-error-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type CertificateTemplate } from "@/services";
import {
  CERTIFICATE_TEMPLATE_DETAIL_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";
import { TEMPLATE_UPDATE } from "@/features/certificates/templates/template-permissions";
import { BackToTemplates } from "./back-to-templates";
import { EditorSkeleton } from "./editor-skeleton";
import { TemplateEditor } from "./template-editor";
import { TemplateHeader } from "./template-header";

/** One version of a template: its form (a draft's can be edited) and its actions. */
export function TemplatePage({ templateId }: { templateId: string }) {
  const t = useTranslations("certificates.templates");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const invalidateCertificates = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const userQuery = useCurrentUser();
  const queryKey = queryKeys.detail(
    CERTIFICATES_QUERY_MODULE,
    CERTIFICATE_TEMPLATE_DETAIL_RESOURCE,
    templateId,
  );
  const query = useQuery({
    queryKey,
    queryFn: () => Services.certificates.fetchTemplate(templateId),
  });

  function showChanged(changed: CertificateTemplate, message: string) {
    queryClient.setQueryData(queryKey, changed);
    invalidateCertificates();
    toast.success(message);
  }

  if (query.error instanceof ApiError && query.error.isNotFound) {
    return (
      <EmptyState
        icon={FileQuestion}
        title={t("notFound.title")}
        description={t("notFound.description")}
        action={<BackToTemplates />}
      />
    );
  }
  if (query.isError && !query.data) {
    return (
      <LoadErrorCard
        message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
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
  if (!query.data || !userQuery.data) return <EditorSkeleton />;

  const template = query.data;
  const currentUser = userQuery.data;
  return (
    <TemplateEditor
      // A version that has just stopped being a draft drops any edits it can no longer save.
      key={template.status}
      currentUser={currentUser}
      template={template}
      editable={template.status === "draft" && hasPermission(currentUser, TEMPLATE_UPDATE)}
      onSaved={(saved) => {
        showChanged(saved, t("saved"));
      }}
      renderHeader={({ hasUnsavedChanges }) => (
        <TemplateHeader
          template={template}
          currentUser={currentUser}
          hasUnsavedChanges={hasUnsavedChanges}
          onChanged={showChanged}
        />
      )}
    />
  );
}
