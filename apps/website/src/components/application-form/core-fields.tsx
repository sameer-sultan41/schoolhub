import { Input } from "@schoolhub/ui";
import { COPY } from "@/themes/default/copy";
import { FieldShell, SelectControl } from "./fields";

const NAME_MAX = 150;
const PHONE_MAX = 30;
const EMAIL_MAX = 254;
const GENDERS = ["male", "female", "other", "unspecified"] as const;
const copy = COPY.admissions.apply;

/** `error` only when there is one, so the optional prop stays absent (exactOptionalPropertyTypes). */
function errorProp(error: string | undefined): { error?: string } {
  return error ? { error } : {};
}

/** The applicant and guardian sections every application carries, whatever the campaign's own form adds. */
export function CoreFields({
  values,
  errors,
  classes,
  onChange,
}: {
  values: Record<string, string>;
  errors: Record<string, string>;
  classes: { id: string; name: string }[];
  onChange: (name: string, value: string) => void;
}) {
  const setValue = onChange;
  return (
    <>
      <fieldset className="space-y-4">
        <legend className="font-heading text-lg font-semibold text-foreground">
          {copy.applicantSection}
        </legend>
        <FieldShell
          id="apply-applicant-name"
          label={copy.applicantName}
          {...errorProp(errors.applicant_name)}
        >
          {(aria) => (
            <Input
              id="apply-applicant-name"
              maxLength={NAME_MAX}
              value={values.applicant_name ?? ""}
              onChange={(event) => {
                setValue("applicant_name", event.target.value);
              }}
              {...aria}
            />
          )}
        </FieldShell>
        <FieldShell
          id="apply-applicant-dob"
          label={copy.applicantDob}
          {...errorProp(errors.applicant_dob)}
        >
          {(aria) => (
            <Input
              id="apply-applicant-dob"
              type="date"
              value={values.applicant_dob ?? ""}
              onChange={(event) => {
                setValue("applicant_dob", event.target.value);
              }}
              {...aria}
            />
          )}
        </FieldShell>
        <FieldShell
          id="apply-applicant-gender"
          label={copy.applicantGender}
          {...errorProp(errors.applicant_gender)}
        >
          {(aria) => (
            <SelectControl
              id="apply-applicant-gender"
              value={values.applicant_gender ?? ""}
              placeholder={copy.genderBlank}
              options={GENDERS.map((gender) => ({ value: gender, label: copy.gender[gender] }))}
              onChange={(value) => {
                setValue("applicant_gender", value);
              }}
              {...aria}
            />
          )}
        </FieldShell>
        <FieldShell id="apply-class" label={copy.className} {...errorProp(errors.class_id)}>
          {(aria) => (
            <SelectControl
              id="apply-class"
              value={values.class_id ?? ""}
              placeholder={copy.chooseClass}
              options={classes.map((item) => ({ value: item.id, label: item.name }))}
              onChange={(value) => {
                setValue("class_id", value);
              }}
              {...aria}
            />
          )}
        </FieldShell>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="font-heading text-lg font-semibold text-foreground">
          {copy.guardianSection}
        </legend>
        <FieldShell
          id="apply-guardian-name"
          label={copy.guardianName}
          {...errorProp(errors.guardian_name)}
        >
          {(aria) => (
            <Input
              id="apply-guardian-name"
              maxLength={NAME_MAX}
              autoComplete="name"
              value={values.guardian_name ?? ""}
              onChange={(event) => {
                setValue("guardian_name", event.target.value);
              }}
              {...aria}
            />
          )}
        </FieldShell>
        <FieldShell
          id="apply-guardian-phone"
          label={copy.guardianPhone}
          {...errorProp(errors.guardian_phone)}
        >
          {(aria) => (
            <Input
              id="apply-guardian-phone"
              type="tel"
              maxLength={PHONE_MAX}
              autoComplete="tel"
              value={values.guardian_phone ?? ""}
              onChange={(event) => {
                setValue("guardian_phone", event.target.value);
              }}
              {...aria}
            />
          )}
        </FieldShell>
        <FieldShell
          id="apply-guardian-email"
          label={copy.guardianEmail}
          hint={copy.guardianEmailHint}
          {...errorProp(errors.guardian_email)}
        >
          {(aria) => (
            <Input
              id="apply-guardian-email"
              type="email"
              maxLength={EMAIL_MAX}
              autoComplete="email"
              value={values.guardian_email ?? ""}
              onChange={(event) => {
                setValue("guardian_email", event.target.value);
              }}
              {...aria}
            />
          )}
        </FieldShell>
      </fieldset>
    </>
  );
}
