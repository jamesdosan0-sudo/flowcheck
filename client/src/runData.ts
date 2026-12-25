/* Real-run data helpers: parse a pasted/uploaded CSV list into run
   rows. Pure functions, shared by the dashboard form and tests.
   Header row required; quoted fields and commas supported; plain
   errors name the row so a non-technical user can fix the file. */

export type CsvResult =
  | { ok: true; headers: string[]; rows: Record<string, string>[]; errors: [] }
  | { ok: false; headers: string[]; rows: Record<string, string>[]; errors: string[] };

export const MAX_CSV_ROWS = 500;
export const MAX_CSV_COLUMNS = 40;

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { pushField(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") pushField();
    else if (ch === "\n") pushRow();
    else if (ch !== "\r") field += ch;
  }
  if (field !== "" || row.length) pushRow();
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function parseRunCsv(text: string): CsvResult {
  const lines = parseCsvLines(text);
  if (!lines.length)
    return { ok: false, headers: [], rows: [], errors: ["The list is empty. Paste rows with a header line first, for example: name,customer_phone,time"] };
  const headers = lines[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const errors: string[] = [];
  if (headers.some((h) => !h)) errors.push("A header name is blank. Name every column, for example name,customer_phone,time.");
  if (new Set(headers).size !== headers.length) errors.push("Two columns have the same header name. Rename one so each field is clear.");
  if (headers.length > MAX_CSV_COLUMNS) errors.push(`Too many columns (${headers.length}). Keep at most ${MAX_CSV_COLUMNS}.`);
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i]!;
    if (cells.length !== headers.length) {
      errors.push(`Row ${i + 1} has ${cells.length} value${cells.length === 1 ? "" : "s"} but the header has ${headers.length}. Check for a missing comma.`);
      continue;
    }
    const record: Record<string, string> = {};
    headers.forEach((h, j) => { record[h] = cells[j]!.trim(); });
    rows.push(record);
    if (rows.length > MAX_CSV_ROWS) {
      errors.push(`Too many rows. One run takes at most ${MAX_CSV_ROWS} people; split the list.`);
      break;
    }
  }
  if (!rows.length && !errors.length)
    errors.push("No data rows under the header. Add at least one person.");
  return errors.length
    ? { ok: false, headers, rows, errors }
    : { ok: true, headers, rows, errors: [] };
}

/** Missing required fields across form values and CSV rows. */
export function missingRunData(
  required: string[],
  form: Record<string, string>,
  rows: Record<string, string>[],
): string[] {
  return required.filter((field) => {
    if (form[field]?.trim()) return false;
    return !(rows.length > 0 && rows.every((r) => r[field]?.trim()));
  });
}
