// Prompts, output formats and arithmetic checks for CLF meeting registers.
// Tested on Sankalp CLF photos (3_Pilot/5_CLF_Test). Blank cells come back as
// "" / 0 rather than null: structured outputs allow at most 16 nullable fields
// per schema, and the loan table alone has more.
// To add/remove a column: change it here AND in app.js (CLF_LOAN_COLS) + the pages.

type S = Record<string, unknown>;
const str: S = { type: "string" };
const int: S = { type: "integer" };
const num: S = { type: "number" };
const bool: S = { type: "boolean" };
const nullable = (s: S): S => ({ anyOf: [s, { type: "null" }] });
const obj = (properties: Record<string, S>): S => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
const arr = (items: S): S => ({ type: "array", items });

// ─── 1. Classify ──────────────────────────────────────────
export const CLF_CLASSIFY_PROMPT = `You are processing handwritten registers from CLF (Cluster Level Federation) meetings
of JEEViKA in rural Bihar, India. A CLF's members are Village Organisations (VOs / ग्राम संगठन).
The registers are in Hindi. A single image may show two pages side by side (an open register).

Identify ALL document types visible:
- clf_attendance: Table of VOs (क्रम सं, VO का नाम, गाँव, उपस्थिति ✓/✗, अध्यक्ष, सचिव, अन्य),
  and/or a staff list (नाम, पद, हस्ताक्षर) of staff who attended (MBK, CF, AC etc.)
- clf_minutes: Narrative meeting notes: quorum, who chaired, numbered agenda / topics discussed
- clf_loan_repayment: Wide table of money received from each VO: VO name, VO बचत, ICF ऋण, सामान्य ऋण,
  PMFME (each मूलधन + ब्याज), BK अंशदान, VRF, दण्ड, कुल, दिनांक. Usually spread over two facing pages.
- cover_page, empty_template, other

meeting_date is DD/MM/YYYY or null.

Also judge PHOTO QUALITY: could a careful person reliably read the handwritten names and numbers?
Set readable=false only if important parts cannot be read reliably. problem is the main reason (none if readable):
blurry, cut_off (part of the table or totals outside the photo), too_dark, glare,
not_a_register (not a page from a CLF meeting register), other.
note is one short English sentence for the uploader; note_hi the same in simple Hindi (Devanagari).`;

export const CLF_CLASSIFY_SCHEMA = obj({
  photo_quality: obj({
    readable: bool,
    problem: { type: "string", enum: ["none", "blurry", "cut_off", "too_dark", "glare", "not_a_register", "other"] },
    note: str,
    note_hi: str,
  }),
  pages: arr(obj({
    position: { type: "string", enum: ["left", "right", "full"] },
    type: { type: "string", enum: ["clf_attendance", "clf_minutes", "clf_loan_repayment", "cover_page", "empty_template", "other"] },
    meeting_date: nullable(str),
    register_page_number: nullable(int),
  })),
});

const COMMON = `
Handwriting: digits 1/4/7 and 5/6 are easily confused; read carefully. If a value is struck out and
rewritten, use the corrected (not struck-out) value. Text written diagonally inside a cell still
belongs to that row. Give every name twice: *_hi in Devanagari exactly as written, and the plain
field transliterated to Roman script. For blank cells or dashes ("—") use "" for text and 0 for amounts.
If you remain unsure about a value after re-reading, add its path to low_confidence_fields,
e.g. "vos[3].present" or "rows[12].icf_interest" (0-based index).`;

// ─── 2a. Attendance (VOs + staff) ─────────────────────────
export const CLF_ATTENDANCE_PROMPT = `Extract the CLF attendance from this page.
1. Header (if on this page): meeting date (DD/MM/YYYY), meeting number (बैठक संख्या), CLF name from the opening sentence.
2. VO table: one entry per numbered row: serial number, VO name, village (often written diagonally),
   present = "P" for ✓ and "A" for ✗ ("" if blank). If a mark was changed (e.g. a tick with an extra
   stroke turning it into a cross), use the final mark and mark it as unsure. Then the representatives
   named under अध्यक्ष (president), सचिव (secretary) and अन्य (others). Use "" where the cell has only a dash.
3. Staff table (rows with नाम / पद / हस्ताक्षर, e.g. MBK, CF, AC In-charge): name, designation,
   and whether a signature is present. Skip empty numbered rows.
` + COMMON;

const person = (k: string): Record<string, S> => ({ [k + "_hi"]: str, [k]: str });
export const CLF_ATTENDANCE_SCHEMA = obj({
  meeting_date: nullable(str),
  meeting_number: nullable(int),
  clf_name_hi: str,
  clf_name: str,
  low_confidence_fields: arr(str),
  vos: arr(obj({
    serial: int, vo_name_hi: str, vo_name: str, village_hi: str, village: str,
    present: { type: "string", enum: ["P", "A", ""] },
    ...person("president"), ...person("secretary"), ...person("others"),
  })),
  staff: arr(obj({ serial: int, name: str, designation: str, signed: bool })),
});

// ─── 2b. Minutes / agenda ─────────────────────────────────
export const CLF_MINUTES_PROMPT = `Extract the CLF meeting minutes from this page (ignore any attendance table on it).
Extract: whether the quorum is stated as complete, who chaired the meeting (and their post),
and every numbered agenda item / topic discussed: agenda_items_hi in Hindi exactly as written,
agenda_items translated to English (same order, same count). Keep abbreviations such as
DDU-GKY, MMRY, VO, CF as written. raw_notes: a brief English summary; raw_notes_hi the same in simple Hindi.
meeting_date as DD/MM/YYYY if written on this page.
` + COMMON;

export const CLF_MINUTES_SCHEMA = obj({
  meeting_date: nullable(str),
  meeting_number: nullable(int),
  low_confidence_fields: arr(str),
  quorum_complete: nullable(bool),
  chaired_by_hi: str,
  chaired_by: str,
  agenda_items_hi: arr(str),
  agenda_items: arr(str),
  raw_notes: str,
  raw_notes_hi: str,
});

// ─── 2c. Loan repayments received from VOs ────────────────
// Every amount column; their sum should equal `total`.
export const LOAN_AMOUNTS = ["ldp", "vo_savings", "icf_principal", "icf_interest", "general_principal",
  "general_interest", "pmfme_principal", "pmfme_interest", "bk_contribution", "vrf", "penalty"];

const LOAN_PROMPT = `Extract the CLF loan-repayment table (money received by the CLF from each VO).
It usually spans two facing pages: VO names are only on the LEFT page, so match each right-page value
to its VO row by following the ruled line across the fold. Rows on the right page often drift slightly
up or down relative to the left page, so follow the lines carefully.

Columns, left to right:
- क्रम सं (serial), VO का नाम (vo_name)
- गाँव: ignore
- LDP (narrow column, usually empty; ldp)
- VO बचत (vo_savings, usually 50/100)
- ICF ऋण: मूलधन (icf_principal), ब्याज (icf_interest)
- सामान्य ऋण: मूलधन (general_principal), ब्याज (general_interest)
- PMFME: मूलधन (pmfme_principal), ब्याज (pmfme_interest)
- BK अंशदान (bk_contribution), VRF राशि (vrf), दण्ड (penalty), कुल (total), दिनांक (date, DD/MM/YYYY)

CHECK: for every row, the sum of ldp through penalty should equal total. If it does not,
re-examine the row, especially which row each right-page number belongs to and digits like 1/7, 5/6.
But copy total EXACTLY as written in the कुल cell: never calculate it or change it to make the row add up
(the register itself may have addition mistakes, and the team needs to see them). If a cell holds two
figures (one struck out or written above the other), use the final one and mark the cell as unsure.
An arrow "←" or line in a cell means blank (0). Amounts may have decimals (e.g. 12399.28).
Also extract the column totals written at the bottom (totals_row), using the corrected value where struck out.
period_hi is the heading at the top (e.g. the months), period its English translation.
` + COMMON;

export type Vo = { serial: number; name_hi: string; name?: string; village_hi?: string };

// With a confirmed VO list, names are taken from the list by serial number.
export function loanPrompt(voList: Vo[] | null): string {
  if (!voList?.length) return LOAN_PROMPT;
  const lines = voList.map((v) => `${v.serial}. ${v.name_hi}`).join("\n");
  return LOAN_PROMPT + `

VO LIST for this CLF (confirmed). The VO names in the register are handwritten and hard to read: for each
row, take vo_name_hi from this list using the row's serial number (क्रम सं). If the serial number and the
written name clearly disagree, still use the list name and mark vo_name as unsure.
${lines}`;
}

const amounts: Record<string, S> = Object.fromEntries(LOAN_AMOUNTS.map((k) => [k, num]));
export const CLF_LOAN_SCHEMA = obj({
  period_hi: str,
  period: str,
  low_confidence_fields: arr(str),
  rows: arr(obj({ serial: int, vo_name_hi: str, vo_name: str, ...amounts, total: num, date: str })),
  totals_row: obj({ ...amounts, total: num }),
});

// ─── Arithmetic checks (same rules as app.js) ─────────────
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const close = (a: number, b: number) => Math.abs(a - b) < 0.01;
const round2 = (x: number) => Math.round(x * 100) / 100;

// deno-lint-ignore no-explicit-any
export function clfFlags(type: string, data: any): string[] {
  const flags: string[] = [];
  if (type !== "clf_loan_repayment") return flags;
  const rows = data.rows ?? [];
  for (const r of rows) {
    const parts = LOAN_AMOUNTS.map((k) => r[k]).filter(isNum);
    const sum = round2(parts.reduce((a, b) => a + b, 0));
    if (isNum(r.total) && (r.total !== 0 || sum !== 0) && !close(sum, r.total)) {
      flags.push(`Row ${r.serial ?? "?"} ${r.vo_name || r.vo_name_hi || ""}: parts add to ${sum}, total says ${r.total}`);
    }
  }
  const tot = data.totals_row ?? {};
  for (const k of [...LOAN_AMOUNTS, "total"]) {
    const sum = round2(rows.map((r: S) => r[k]).filter(isNum).reduce((a: number, b: number) => a + b, 0));
    if (isNum(tot[k]) && tot[k] !== 0 && !close(sum, tot[k])) {
      flags.push(`Column ${k}: rows add to ${sum}, totals row says ${tot[k]}`);
    }
  }
  return flags;
}
