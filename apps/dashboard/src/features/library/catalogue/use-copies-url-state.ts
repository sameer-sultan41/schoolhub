"use client";

import { useCallback } from "react";

import { useUrlParams } from "@/hooks/use-url-params";
import { Regex } from "@/lib/regex";
import {
  COPIES_PAGE_URL_KEY,
  COPIES_STATUS_URL_KEY,
} from "@/services/modules/library/copies/copies-constant";
import { parseCopyStatus } from "@/services/modules/library/copies/copies-helper";

/** The copy list's status filter and page, under their own URL keys: the directory behind the
 * sheet owns `page` and `search`. Page 1 is the absence of the key. */
export function useCopiesUrlState() {
  const { searchParams, setParams } = useUrlParams();
  const rawPage = searchParams.get(COPIES_PAGE_URL_KEY);
  const pageIndex =
    rawPage !== null && Regex.POSITIVE_INTEGER.test(rawPage) ? Number(rawPage) - 1 : 0;

  const setPageIndex = useCallback(
    (index: number) => {
      setParams({ [COPIES_PAGE_URL_KEY]: index > 0 ? String(index + 1) : null });
    },
    [setParams],
  );
  /** `""` for every status; a new filter starts from page 1. */
  const setStatus = useCallback(
    (status: string) => {
      setParams({ [COPIES_STATUS_URL_KEY]: status || null, [COPIES_PAGE_URL_KEY]: null });
    },
    [setParams],
  );

  return {
    status: parseCopyStatus(searchParams.get(COPIES_STATUS_URL_KEY)),
    setStatus,
    pageIndex,
    setPageIndex,
  };
}
