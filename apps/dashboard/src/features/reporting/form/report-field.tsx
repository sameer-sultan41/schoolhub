import type { ReactNode } from "react";

export interface ReportFieldProps {
  /** Shown above the control, which carries the same name itself. */
  label: string;
  error?: string;
  children: ReactNode;
}

/** One control of the report form, with its name above it and what is wrong with it below. */
export function ReportField({ label, error, children }: ReportFieldProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span aria-hidden="true" className="text-sm font-medium text-foreground">
        {label}
      </span>
      {children}
      {error !== undefined && (
        <p role="alert" className="max-w-prose text-sm break-words text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
