"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { AuthenticatedUser } from "@schoolhub/types";
import { Alert, AlertDescription, Button, Card, CardContent, Form } from "@schoolhub/ui";

import type { CertificateTemplate } from "@/services";
import { StarterPicker } from "./starter-picker";
import { TemplateFields } from "./template-fields";
import { useAiDraft } from "./use-ai-draft";
import { useChangedElsewhere } from "./use-changed-elsewhere";
import { useTemplateForm } from "./use-template-form";
import { useMergeFieldCatalogue } from "./use-template-options";
import { useUploadingRows } from "./use-uploading-rows";

interface TemplateEditorProps {
  currentUser: AuthenticatedUser;
  /** The version shown; leave out for a new template. */
  template?: CertificateTemplate;
  /** Whether the viewer may save: a new template, or a draft they may edit. */
  editable: boolean;
  onSaved: (saved: CertificateTemplate) => void;
  /** The heading and actions above the form; some of them wait for a save. */
  renderHeader: (state: { hasUnsavedChanges: boolean }) => ReactNode;
}

/** The template form under its heading. A draft changed elsewhere is loaded into it, unless that
 * would lose unsaved changes: then the user is asked. */
export function TemplateEditor({
  currentUser,
  template,
  editable,
  onSaved,
  renderHeader,
}: TemplateEditorProps) {
  const t = useTranslations("certificates.templates");
  const tCommon = useTranslations("common");
  const catalogue = useMergeFieldCatalogue(editable);
  const mergeFields = catalogue.data ?? [];
  const { isUploading, setRowUploading } = useUploadingRows();
  const { form, filledAt, fill, handleSubmit, formError, clearFormError, isPending } =
    useTemplateForm({ template, catalogue: mergeFields, onSaved });
  const aiDraft = useAiDraft(form, filledAt);
  const { isDrafting } = aiDraft;
  const { isDirty } = form.formState;
  const hasUnsavedChanges = isDirty || isUploading || isDrafting;
  const isChangedElsewhere = useChangedElsewhere({ template, filledAt, hasUnsavedChanges, fill });

  return (
    <div className="space-y-6">
      {renderHeader({ hasUnsavedChanges })}
      <Card>
        <CardContent className="p-6">
          <Form {...form}>
            <form noValidate onSubmit={handleSubmit} className="space-y-6">
              {formError && <Alert variant="destructive">{formError}</Alert>}
              {template && isChangedElsewhere && !isPending && (
                <Alert variant="warning" appearance="light">
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                    {t("changedElsewhere.notice")}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isUploading || isDrafting}
                      onClick={() => {
                        fill(template);
                        clearFormError();
                      }}
                    >
                      {t("changedElsewhere.load")}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {/* Also locked while saving or drafting: the reply replaces what the form holds. */}
              <fieldset
                disabled={!editable || isPending || isDrafting}
                className="min-w-0 space-y-8"
              >
                {!template && <StarterPicker form={form} onApplied={aiDraft.forgetDraft} />}
                <TemplateFields
                  currentUser={currentUser}
                  form={form}
                  editable={editable}
                  isNew={!template}
                  catalogue={mergeFields}
                  catalogueFailed={catalogue.isError && !catalogue.data}
                  aiDraft={aiDraft}
                  isUploading={isUploading}
                  onUploadingChange={setRowUploading}
                />
              </fieldset>
              {editable && (
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!isDirty || isUploading || isDrafting}
                  isLoading={isPending}
                  loadingLabel={tCommon("saving")}
                >
                  {t(template ? "actions.save" : "actions.createDraft")}
                </Button>
              )}
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
