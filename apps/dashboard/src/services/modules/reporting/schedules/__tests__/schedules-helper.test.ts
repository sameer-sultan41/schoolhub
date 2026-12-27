import {
  buildScheduleInput,
  buildScheduleUpdate,
  defaultScheduleFormValues,
  recordToScheduleFormValues,
  scheduleErrorField,
} from "../schedules-helper";
import { createScheduleFormSchema } from "../schedules.schema";
import { AYESHA, PRINCIPALS, reportSchedule } from "./schedules-fixtures";

const schema = createScheduleFormSchema({
  required: "required",
  quarterHour: "quarter hour",
  recipients: "recipients",
});

describe("schedules-helper", () => {
  it("sends a day only with the frequency that takes it", () => {
    const values = { ...defaultScheduleFormValues(), format: "pdf", weekday: "4", day: "31" };
    const runAt = (frequency: "daily" | "weekly" | "monthly" | "term_end") =>
      buildScheduleInput({ ...values, frequency }, "saved-1").run_at;

    expect(runAt("daily")).toEqual({ time: "07:30" });
    expect(runAt("weekly")).toEqual({ time: "07:30", weekday: 4 });
    expect(runAt("monthly")).toEqual({ time: "07:30", day: 31 });
    expect(runAt("term_end")).toEqual({ time: "07:30" });
  });

  it("sends only what an edit changed", () => {
    const record = reportSchedule();
    const values = recordToScheduleFormValues(record);

    expect(buildScheduleUpdate(values, record)).toEqual({});
    expect(buildScheduleUpdate({ ...values, frequency: "daily" }, record)).toEqual({
      frequency: "daily",
    });
    expect(buildScheduleUpdate({ ...values, time: "08:00" }, record)).toEqual({
      run_at: { time: "08:00", weekday: 0 },
    });
    expect(buildScheduleUpdate({ ...values, frequency: "monthly", day: "5" }, record)).toEqual({
      frequency: "monthly",
      run_at: { time: "07:30", day: 5 },
    });
    expect(
      buildScheduleUpdate({ ...values, recipients: [...values.recipients].reverse() }, record),
    ).toEqual({});
  });

  it("keeps a recipient that is no longer available when another is added", () => {
    const record = reportSchedule({
      recipient_users: [{ id: "gone", name: null }],
      recipient_roles: [PRINCIPALS],
    });
    const values = recordToScheduleFormValues(record);

    expect(
      buildScheduleUpdate(
        { ...values, recipients: [...values.recipients, { kind: "user", ...AYESHA }] },
        record,
      ),
    ).toEqual({ recipients: { user_ids: ["gone", AYESHA.id], role_ids: [PRINCIPALS.id] } });
  });

  it("puts a server error on the field that shows it", () => {
    expect(scheduleErrorField("run_at.time")).toBe("time");
    expect(scheduleErrorField("recipients.user_ids")).toBe("recipients");
    expect(scheduleErrorField("format")).toBeUndefined();
  });

  it.each([
    ["07:30", undefined],
    ["23:45", undefined],
    ["07:31", "quarter hour"],
    ["24:00", "quarter hour"],
    ["", "required"],
  ])("checks the time %j", (time, message) => {
    const result = schema.safeParse({
      ...recordToScheduleFormValues(reportSchedule()),
      time,
    });

    expect(result.error?.issues[0]?.message).toBe(message);
  });
});
