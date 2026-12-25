import type { Page } from "@schoolhub/types";

import { fetchAllNumberedPages, fetchAllPages, MAX_PAGES } from "../fetch-all-pages";

function page(items: number[], next: string | null): Page<number> {
  return { items, pagination: { next_cursor: next, previous_cursor: null, page_size: 1 } };
}

describe("fetchAllPages", () => {
  it("follows the cursor until the last page and returns every row", async () => {
    const fetchPage = jest
      .fn<Promise<Page<number>>, [string | undefined]>()
      .mockResolvedValueOnce(page([1], "c2"))
      .mockResolvedValueOnce(page([2], null));

    await expect(fetchAllPages(fetchPage)).resolves.toEqual([1, 2]);
    expect(fetchPage).toHaveBeenNthCalledWith(1, undefined);
    expect(fetchPage).toHaveBeenNthCalledWith(2, "c2");
  });

  it("throws, rather than cutting rows off, when the cap is hit with a next cursor left", async () => {
    const fetchPage = jest
      .fn<Promise<Page<number>>, [string | undefined]>()
      .mockResolvedValue(page([1], "more"));

    await expect(fetchAllPages(fetchPage)).rejects.toThrow(/more than 20 pages/);
    expect(fetchPage).toHaveBeenCalledTimes(MAX_PAGES);
  });

  it("returns the rows when the last allowed page has no next cursor", async () => {
    const fetchPage = jest.fn<Promise<Page<number>>, [string | undefined]>();
    for (let i = 1; i < MAX_PAGES; i += 1)
      fetchPage.mockResolvedValueOnce(page([i], `c${String(i)}`));
    fetchPage.mockResolvedValueOnce(page([MAX_PAGES], null));

    await expect(fetchAllPages(fetchPage)).resolves.toHaveLength(MAX_PAGES);
  });
});

describe("fetchAllNumberedPages", () => {
  function numbered(items: number[], page: number, totalPages: number): Page<number> {
    return {
      items,
      pagination: { page, page_size: 1, total_count: totalPages, total_pages: totalPages },
    };
  }

  it("reads every page the server reports and returns every row", async () => {
    const fetchPage = jest.fn((page: number) => Promise.resolve(numbered([page * 10], page, 3)));

    await expect(fetchAllNumberedPages(fetchPage)).resolves.toEqual([10, 20, 30]);
    expect(fetchPage.mock.calls).toEqual([[1], [2], [3]]);
  });

  it("asks once for an empty list", async () => {
    const fetchPage = jest.fn(() => Promise.resolve(numbered([], 1, 0)));

    await expect(fetchAllNumberedPages(fetchPage)).resolves.toEqual([]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("throws, rather than cutting rows off, when the list is longer than the cap", async () => {
    const fetchPage = jest.fn((page: number) =>
      Promise.resolve(numbered([page], page, MAX_PAGES + 1)),
    );

    await expect(fetchAllNumberedPages(fetchPage)).rejects.toThrow(/more than 20 pages/);
    expect(fetchPage).toHaveBeenCalledTimes(MAX_PAGES);
  });
});
