import { useState } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ReportFilterForm } from "@/features/reporting/form/report-filter-form";
import type { CatalogFormValues, ReportDefinition } from "@/services";
import {
  byMethod,
  CAMPUS_ID,
  everyFilter,
  EXAM_ID,
  gradeDistribution,
  reportFilter,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import { lastArg, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";
import {
  fetchFilterOption,
  fetchFilterOptions,
  refusal,
  stubReporting,
} from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const onChange = jest.fn<undefined, [CatalogFormValues]>();

const BLANK: CatalogFormValues = {
  filters: {},
  period: { name: "this_month", from: "", to: "", date: "" },
  compare: "",
  unreadable: [],
};

/** The form as a page holds it: values in state, nothing in the address. */
function Held(props: {
  definition: ReportDefinition;
  initial: CatalogFormValues;
  errors?: Record<string, string>;
  today?: string;
}) {
  const [value, setValue] = useState(props.initial);
  return (
    <ReportFilterForm
      definition={props.definition}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      errors={props.errors}
      today={props.today}
    />
  );
}

function renderForm(
  definition: ReportDefinition,
  { initial = BLANK, ...props }: Partial<Omit<Parameters<typeof Held>[0], "definition">> = {},
) {
  renderWithProviders(<Held definition={definition} initial={initial} {...props} />);
  return userEvent.setup();
}

describe("ReportFilterForm", () => {
  beforeEach(() => {
    stubReporting("/reports/x");
  });

  it("filter form shows only the report's filters", () => {
    renderForm(everyFilter());

    expect(screen.getByRole("button", { name: "Choose: Section" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Member type" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Attendance below (%)" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Period" })).toBeInTheDocument();
    expect(screen.queryByText("Campus")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Compare with" })).not.toBeInTheDocument();
  });

  it("shows no period for a report without one, and nothing for one that takes nothing", () => {
    renderForm(gradeDistribution());
    expect(screen.getByRole("button", { name: "Choose: Exam (required)" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Period" })).not.toBeInTheDocument();
  });

  it("renders nothing for a report that takes nothing", () => {
    renderForm(gradeDistribution({ filters: [] }));
    expect(screen.queryByRole("group", { name: "Report filters" })).not.toBeInTheDocument();
  });

  it("offers an enum's own choices, translated", async () => {
    const user = renderForm(everyFilter());

    await pick(user, "Member type", "Staff");
    expect(lastArg(onChange)).toMatchObject({ filters: { member_type: "staff" } });
    await pick(user, "Member type", "All");
    expect(lastArg(onChange)).toMatchObject({ filters: { member_type: "" } });
  });

  it("names what an unset choice means where it is not every row", () => {
    renderForm(
      byMethod({
        filters: [reportFilter("view", { kind: "enum", choices: ["most_issued", "idle"] })],
      }),
    );
    expect(screen.getByRole("combobox", { name: "Titles to show" })).toHaveTextContent(
      "Most issued (default)",
    );
  });

  it.each([
    ["abc", "Enter a number."],
    ["101", "Enter a number from 0 to 100."],
    ["75.55", "Use at most 1 decimal place."],
  ])("says what is wrong with the number %s", async (typed, message) => {
    const user = renderForm(everyFilter());
    const input = screen.getByRole("textbox", { name: "Attendance below (%)" });

    await user.type(input, typed);

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription(message);
    expect(input).toHaveValue(typed);
  });

  it.each([
    [{ maximum: null }, "-1", "Enter 0 or more."],
    [{ minimum: null }, "101", "Enter 100 or less."],
  ])("words a single limit %j", (limits, typed, message) => {
    const threshold = { minimum: "0", maximum: "100", ...limits };
    renderForm(
      byMethod({ filters: [reportFilter("threshold", { kind: "decimal", ...threshold })] }),
      { initial: { ...BLANK, filters: { threshold: typed } } },
    );
    expect(screen.getByRole("alert")).toHaveTextContent(message);
  });

  describe("a date filter", () => {
    const since = byMethod({ filters: [reportFilter("since", { kind: "date" })] });

    it("takes a date, and refuses a five-digit year", () => {
      renderForm(since);
      const input = screen.getByLabelText("Since");
      expect(input).toHaveAttribute("type", "date");
      expect(input).toHaveAttribute("max", "9999-12-31");
      expect(input).toBeValid();

      fireEvent.change(input, { target: { value: "20266-12-01" } });

      expect(input).toBeInvalid();
      expect(input).toHaveAccessibleDescription("Enter a date with a four-digit year.");
    });

    it("can be cleared of a date the link did not spell", async () => {
      const user = renderForm(since, { initial: { ...BLANK, unreadable: ["filters.since"] } });

      await user.click(screen.getByRole("button", { name: "Clear: Since" }));

      expect(lastArg(onChange)).toEqual({ ...BLANK, filters: { since: "" } });
      expect(screen.getByLabelText("Since")).toHaveFocus();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("takes All in place of a choice the link did not spell", async () => {
    const user = renderForm(everyFilter(), {
      initial: { ...BLANK, unreadable: ["filters.member_type", "period"] },
    });

    await pick(user, "Member type", "All");

    expect(lastArg(onChange)).toEqual({
      ...BLANK,
      filters: { member_type: "" },
      unreadable: ["period"],
    });
  });

  it("starts custom dates at the school's month and day", async () => {
    const user = renderForm(byMethod(), { today: "2026-12-21" });

    await pick(user, "Period", "Custom dates");

    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-21");
  });

  it("asks for the dates while the school's day is not known", async () => {
    const user = renderForm(byMethod());

    await pick(user, "Period", "Custom dates");

    expect(screen.getByRole("alert")).toHaveTextContent("Choose both dates.");
    for (const name of ["From", "To"]) {
      expect(screen.getByLabelText(name)).toHaveAccessibleDescription("Choose both dates.");
      expect(screen.getByLabelText(name)).toHaveAttribute("max", "9999-12-31");
    }
    expect(screen.getByRole("combobox", { name: "Period" })).toBeValid();
  });

  it("offers one day for a report as of a day", async () => {
    const user = renderForm(byMethod({ period: "as_of" }), {
      initial: { ...BLANK, period: { ...BLANK.period, name: "today" } },
      today: "2026-12-21",
    });

    await user.click(screen.getByRole("combobox", { name: "Period" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Today",
      "Yesterday",
      "Custom dates",
    ]);
    await user.click(screen.getByRole("option", { name: "Custom dates" }));
    const day = screen.getByLabelText("Date");
    expect(day).toHaveValue("2026-12-21");
    expect(day).toHaveAttribute("max", "9999-12-31");
    await user.clear(day);
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a date.");
    expect(day).toHaveAccessibleDescription("Choose a date.");
  });

  it("offers a comparison only where the report has one", async () => {
    const user = renderForm(byMethod());

    await pick(user, "Compare with", "Same dates last year");

    expect(lastArg(onChange)).toMatchObject({ compare: "previous_year" });
  });

  it("shows the server's reasons under their controls", () => {
    renderForm(byMethod(), {
      errors: { "filters.campus": "Not available.", period: "Too long.", compare: "No." },
    });
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "Not available.",
      "Too long.",
      "No.",
    ]);
    const campus = screen.getByRole("button", { name: "Choose: Campus" });
    const period = screen.getByRole("combobox", { name: "Period" });
    const compare = screen.getByRole("combobox", { name: "Compare with" });
    expect(campus).toHaveAccessibleDescription("Not available.");
    expect(period).toHaveAccessibleDescription("Too long.");
    expect(compare).toHaveAccessibleDescription("No.");
    for (const control of [campus, period, compare]) expect(control).toBeInvalid();
  });

  describe("a filter on another record", () => {
    it("searches its choices, and names and clears the one picked", async () => {
      fetchFilterOptions.mockResolvedValue([{ id: EXAM_ID, label: "Midterm 2026" }]);
      const user = renderForm(gradeDistribution());
      expect(fetchFilterOptions).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Choose: Exam (required)" }));
      await user.type(screen.getByRole("textbox", { name: "Search: Exam (required)" }), "mid");
      await waitFor(() => {
        expect(fetchFilterOptions).toHaveBeenLastCalledWith(
          "exams.grade-distribution",
          "exam",
          "mid",
        );
      });
      await user.click(await screen.findByRole("button", { name: "Midterm 2026" }));

      expect(lastArg(onChange)).toMatchObject({ filters: { exam: EXAM_ID } });
      expect(screen.getByText("Midterm 2026")).toBeInTheDocument();
      expect(fetchFilterOption).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Clear: Exam (required)" }));
      expect(lastArg(onChange)).toMatchObject({ filters: { exam: "" } });
      expect(screen.queryByText("Midterm 2026")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Choose: Exam (required)" })).toHaveFocus();
    });

    it("cuts a pasted search to what the API takes", async () => {
      const user = renderForm(byMethod());

      await user.click(screen.getByRole("button", { name: "Choose: Campus" }));
      const search = screen.getByRole("textbox", { name: "Search: Campus" });
      await user.click(search);
      await user.paste("x".repeat(300));

      expect(search).toHaveValue("x".repeat(100));
    });

    it.each(["\u{1F600}", "\u0627\u0645\u062A\u062D\u0627\u0646", "a\u200Bb"])(
      "sends %j as it was typed, and says when nothing matches",
      async (text) => {
        const user = renderForm(byMethod());

        await user.click(screen.getByRole("button", { name: "Choose: Campus" }));
        await user.click(screen.getByRole("textbox", { name: "Search: Campus" }));
        await user.paste(text);

        await waitFor(() => {
          expect(fetchFilterOptions).toHaveBeenLastCalledWith(byMethod().key, "campus", text);
        });
        expect(await screen.findByText("No matches.")).toBeInTheDocument();
      },
    );

    it("reads the choices again when it is reopened after the network failed", async () => {
      fetchFilterOptions.mockRejectedValueOnce(refusal(0, "network_error"));
      fetchFilterOptions.mockResolvedValue([{ id: CAMPUS_ID, label: "North campus" }]);
      const user = renderForm(byMethod());
      const trigger = screen.getByRole("button", { name: "Choose: Campus" });

      await user.click(trigger);
      expect(
        await screen.findByText("We could not reach the server. Check your connection."),
      ).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await user.click(trigger);

      expect(await screen.findByRole("button", { name: "North campus" })).toBeInTheDocument();
    });

    it("names an id that came from a link", async () => {
      fetchFilterOption.mockResolvedValue({ id: CAMPUS_ID, label: "North campus" });
      renderForm(byMethod(), { initial: { ...BLANK, filters: { campus: CAMPUS_ID } } });

      expect(await screen.findByText("North campus")).toBeInTheDocument();
      expect(fetchFilterOption).toHaveBeenCalledWith(byMethod().key, "campus", CAMPUS_ID);
    });

    it("never prints an id nobody can name", async () => {
      renderForm(byMethod(), { initial: { ...BLANK, filters: { campus: CAMPUS_ID } } });

      expect(await screen.findByText("Chosen from the link")).toBeInTheDocument();
      expect(screen.queryByText(CAMPUS_ID)).not.toBeInTheDocument();
    });

    it("says when only the first choices are listed", async () => {
      fetchFilterOptions.mockResolvedValue(
        Array.from({ length: 50 }, (_, index) => ({
          id: `1c2d3e4f-5a6b-4c7d-8e9f-${String(index).padStart(12, "0")}`,
          label: `Campus ${String(index)}`,
        })),
      );
      const user = renderForm(byMethod());

      await user.click(screen.getByRole("button", { name: "Choose: Campus" }));

      expect(
        await screen.findByText("Only the first 50 are listed. Search to find others."),
      ).toBeInTheDocument();
    });

    it("says why the choices could not be read, and Escape closes them", async () => {
      fetchFilterOptions.mockRejectedValue(refusal(403, "module_disabled"));
      const user = renderForm(byMethod());
      const trigger = screen.getByRole("button", { name: "Choose: Campus" });

      await user.click(trigger);
      expect(
        await screen.findByText("This feature is not enabled for your school."),
      ).toBeInTheDocument();
      await user.keyboard("{Escape}");

      expect(screen.queryByRole("textbox", { name: "Search: Campus" })).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
