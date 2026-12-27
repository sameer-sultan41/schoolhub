import type { ReportFormat } from "@/services/shared/report-export";
import type { ScheduleFormValues, ScheduleRecipient } from "./schedules.schema";
import type {
  ReportScheduleCreateInput,
  ReportScheduleRecord,
  ReportScheduleUpdateInput,
  ScheduleRecipientOptions,
} from "./schedules-type";

/** The schedules' pure helpers: plain data in, plain data out. */

export function defaultScheduleFormValues(): ScheduleFormValues {
  return { frequency: "weekly", time: "07:30", weekday: "0", day: "1", format: "", recipients: [] };
}

export function recordToScheduleFormValues(record: ReportScheduleRecord): ScheduleFormValues {
  const defaults = defaultScheduleFormValues();
  return {
    frequency: record.frequency,
    time: record.run_at.time,
    weekday: record.run_at.weekday?.toString() ?? defaults.weekday,
    day: record.run_at.day?.toString() ?? defaults.day,
    format: record.format,
    recipients: [
      ...record.recipient_roles.map((role): ScheduleRecipient => ({ kind: "role", ...role })),
      ...record.recipient_users.map((user): ScheduleRecipient => ({ kind: "user", ...user })),
    ],
  };
}

/** The API refuses a day sent with a frequency that takes none. */
function toRunAt({ frequency, time, weekday, day }: ScheduleFormValues) {
  if (frequency === "weekly") return { time, weekday: Number(weekday) };
  if (frequency === "monthly") return { time, day: Number(day) };
  return { time };
}

function toRecipients(recipients: readonly ScheduleRecipient[]) {
  const idsOf = (kind: ScheduleRecipient["kind"]) =>
    recipients.filter((recipient) => recipient.kind === kind).map(({ id }) => id);
  return { user_ids: idsOf("user"), role_ids: idsOf("role") };
}

/** The form offers only the report's own formats. */
const toFormat = (values: ScheduleFormValues) => values.format as ReportFormat;

export function buildScheduleInput(
  values: ScheduleFormValues,
  savedReportId: string,
): ReportScheduleCreateInput {
  return {
    saved_report_id: savedReportId,
    frequency: values.frequency,
    run_at: toRunAt(values),
    format: toFormat(values),
    recipients: toRecipients(values.recipients),
  };
}

/** The recipients whatever their order, to compare two lists. */
const recipientSet = (recipients: readonly ScheduleRecipient[]) =>
  recipients
    .map(({ kind, id }) => `${kind}:${id}`)
    .sort()
    .join();

/** An edit's body: only what differs from the schedule the form opened with. Recipients go out as
 * a whole list, so one that is no longer available stays in it until it is removed. */
export function buildScheduleUpdate(
  values: ScheduleFormValues,
  record: ReportScheduleRecord,
): ReportScheduleUpdateInput {
  const before = recordToScheduleFormValues(record);
  const update: ReportScheduleUpdateInput = {};
  if (values.frequency !== before.frequency) update.frequency = values.frequency;
  const runAt = toRunAt(values);
  // A frequency sent alone keeps the time.
  const isMoved =
    runAt.time !== record.run_at.time ||
    (runAt.weekday !== undefined && runAt.weekday !== record.run_at.weekday) ||
    (runAt.day !== undefined && runAt.day !== record.run_at.day);
  if (isMoved) update.run_at = runAt;
  if (values.format !== before.format) update.format = toFormat(values);
  if (recipientSet(values.recipients) !== recipientSet(before.recipients)) {
    update.recipients = toRecipients(values.recipients);
  }
  return update;
}

/** The form field an API error belongs to: `run_at.time` is `time`, a list of ids `recipients`. */
export function scheduleErrorField(field: string): string | undefined {
  if (field.startsWith("run_at.")) return field.slice("run_at.".length);
  return field.startsWith("recipients.") ? "recipients" : undefined;
}

/** Roles first: they are few, and the usual choice. */
export function toRecipientChoices({
  users,
  roles,
}: ScheduleRecipientOptions): ScheduleRecipient[] {
  return [
    ...roles.map(({ id, label }): ScheduleRecipient => ({ kind: "role", id, name: label })),
    ...users.map(({ id, label }): ScheduleRecipient => ({ kind: "user", id, name: label })),
  ];
}
