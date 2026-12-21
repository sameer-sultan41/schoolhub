import { trackingHref } from "@/lib/application-token";
import { COPY } from "@/themes/default/copy";

const copy = COPY.admissions.apply;

/** Shown once after a submit: the only time the private tracking link is displayed. */
export function Confirmation({ applicationNo, token }: { applicationNo: string; token: string }) {
  return (
    <div className="space-y-4" role="status">
      <h3 className="font-heading text-xl font-semibold text-foreground">
        {copy.submittedHeading}
      </h3>
      <p>{copy.submittedNumber(applicationNo)}</p>
      <p>{copy.trackingIntro}</p>
      <p className="rounded-md border border-border bg-muted p-3 text-sm break-all text-foreground">
        {trackingHref(token)}
      </p>
      <p className="text-sm text-muted-foreground">{copy.bookmark}</p>
      <p className="text-sm text-muted-foreground">{copy.phoneOnly}</p>
      <a
        href={trackingHref(token)}
        className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
      >
        {copy.openTracking}
      </a>
    </div>
  );
}
