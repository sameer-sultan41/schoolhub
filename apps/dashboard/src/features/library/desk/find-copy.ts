import { Services, type BookCopyRecord } from "@/services";
import { ScanError } from "./scan-error";

/** The copy a scan names, or a `ScanError` with `notFound` when none does. */
export async function findScannedCopy(code: string, notFound: string): Promise<BookCopyRecord> {
  const copy = await Services.bookCopies.findCopyByCode(code.trim());
  if (!copy) throw new ScanError(notFound);
  return copy;
}
