import { useId, type ReactNode } from "react";

/** Ties a control to the error shown under it; both are undefined while there is none. */
export interface ReportFieldErrorProps {
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

export interface ReportFieldProps {
  /** Shown above the control, which carries the same name itself. */
  label: string;
  error?: string;
  /** Renders the control, with these props on whatever takes the focus. */
  children: (errorProps: ReportFieldErrorProps) => ReactNode;
}

/** One control of the report form, with its name above it and what is wrong with it below. */
export function ReportField({ label, error, children }: ReportFieldProps) {
  const errorId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span aria-hidden="true" className="text-sm font-medium text-foreground">
        {label}
      </span>
      {children(error === undefined ? {} : { "aria-invalid": true, "aria-describedby": errorId })}
      {error !== undefined && (
        <p id={errorId} role="alert" className="max-w-prose text-sm break-words text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
