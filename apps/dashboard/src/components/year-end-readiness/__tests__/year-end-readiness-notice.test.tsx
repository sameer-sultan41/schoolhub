import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { UnfinishedWork, YearEndReadiness } from "@/services";
import {
  apiError,
  unprocessable,
} from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { unfinishedWork, yearEndReadiness } from "@/test-fixtures/year-end";
import { renderWithClient } from "@/test-utils";

import { useYearEndReadiness } from "../use-year-end-readiness";
import { YearEndReadinessNotice } from "../year-end-readiness-notice";

const load = jest.fn<Promise<YearEndReadiness>, []>();
/** What the server answers when the test presses "Refuse". */
let refusal: unknown;

function Dialog({ enabled }: { enabled: boolean }) {
  const readiness = useYearEndReadiness({ queryKey: ["readiness"], load, enabled });
  return (
    <>
      <YearEndReadinessNotice readiness={readiness} />
      <button type="button" disabled={readiness.isConfirmDisabled}>
        Confirm
      </button>
      <button
        type="button"
        onClick={() => {
          readiness.onRefused(refusal);
        }}
      >
        Refuse
      </button>
    </>
  );
}

function renderNotice(enabled = true) {
  renderWithClient(<Dialog enabled={enabled} />);
  return userEvent.setup();
}

const confirmButton = () => screen.getByRole("button", { name: "Confirm" });
const tick = () => screen.findByRole("checkbox", { name: /want to continue anyway/ });

const SENTENCES: [string, UnfinishedWork, string][] = [
  [
    "a session still running",
    unfinishedWork({
      code: "session_not_ended",
      count: 1,
      names: ["2026-27"],
      ends_on: "2027-03-31",
    }),
    "2026-27 runs until March 31st, 2027. These students will leave its attendance registers now.",
  ],
  [
    "exams, counting the ones it does not name",
    unfinishedWork({ count: 7, names: ["Midterm", "Annual"] }),
    "7 exams have no published results: Midterm, Annual and 5 more. " +
      "Students who have moved on are left out when results are processed.",
  ],
  [
    "one promotion batch",
    unfinishedWork({ code: "pending_promotions", count: 1, names: ["Grade 1"] }),
    "1 promotion batch has not been executed: Grade 1.",
  ],
  [
    "students left in the session",
    unfinishedWork({ code: "students_not_promoted", count: 3, names: [] }),
    "3 students are still enrolled in this session: not promoted, retained or graduated.",
  ],
];

describe("year-end readiness", () => {
  beforeEach(() => {
    load.mockReset().mockResolvedValue(yearEndReadiness());
  });

  it("holds the confirm while it checks, then says nothing when all is done", async () => {
    renderNotice();

    expect(screen.getByRole("status")).toHaveTextContent("Checking what is unfinished…");
    expect(confirmButton()).toBeDisabled();
    await waitFor(() => {
      expect(confirmButton()).toBeEnabled();
    });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it.each(SENTENCES)("words %s", async (_name, item, sentence) => {
    load.mockResolvedValue(yearEndReadiness(item));
    renderNotice();

    expect(await screen.findByRole("listitem")).toHaveTextContent(sentence);
  });

  it("holds the confirm until the unfinished work is acknowledged", async () => {
    load.mockResolvedValue(yearEndReadiness(unfinishedWork()));
    const user = renderNotice();

    expect(await tick()).not.toBeChecked();
    expect(confirmButton()).toBeDisabled();

    await user.click(await tick());
    expect(confirmButton()).toBeEnabled();
    expect(await tick()).toBeChecked();

    await user.click(await tick());
    expect(confirmButton()).toBeDisabled();
  });

  it("holds the confirm when the check fails, until a retry answers", async () => {
    load.mockRejectedValueOnce(apiError(400, "unexpected"));
    const user = renderNotice();

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(confirmButton()).toBeEnabled();
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps the confirm held while the failure is on screen", async () => {
    load.mockRejectedValue(apiError(400, "unexpected"));
    renderNotice();

    await screen.findByRole("button", { name: "Try again" });
    expect(confirmButton()).toBeDisabled();
  });

  it("asks again, unticked, when the server says something is unfinished after all", async () => {
    load.mockResolvedValueOnce(yearEndReadiness());
    load.mockResolvedValue(yearEndReadiness(unfinishedWork()));
    const user = renderNotice();
    await waitFor(() => {
      expect(confirmButton()).toBeEnabled();
    });

    refusal = unprocessable("acknowledge_unfinished", "Unfinished work.");
    await user.click(screen.getByRole("button", { name: "Refuse" }));

    expect(await tick()).not.toBeChecked();
    expect(confirmButton()).toBeDisabled();
  });

  it("holds the confirm when that second check fails, whatever the first one said", async () => {
    load.mockResolvedValueOnce(yearEndReadiness());
    load.mockRejectedValue(apiError(400, "unexpected"));
    const user = renderNotice();
    await waitFor(() => {
      expect(confirmButton()).toBeEnabled();
    });

    refusal = unprocessable("acknowledge_unfinished", "Unfinished work.");
    await user.click(screen.getByRole("button", { name: "Refuse" }));

    await screen.findByRole("button", { name: "Try again" });
    expect(confirmButton()).toBeDisabled();
  });

  it("does not check again for any other refusal", async () => {
    const user = renderNotice();
    await waitFor(() => {
      expect(confirmButton()).toBeEnabled();
    });

    refusal = unprocessable("non_field", "Not now.");
    await user.click(screen.getByRole("button", { name: "Refuse" }));

    expect(load).toHaveBeenCalledTimes(1);
    expect(confirmButton()).toBeEnabled();
  });

  it("asks nothing for an action that needs no check", () => {
    renderNotice(false);

    expect(load).not.toHaveBeenCalled();
    expect(confirmButton()).toBeEnabled();
  });
});
