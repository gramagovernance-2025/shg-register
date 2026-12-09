// Prompts, output formats and arithmetic checks for SHG meeting records.
// The output format is enforced by Claude's structured outputs (the reply always
// matches the schema). Member-table columns and cash-book lines are listed once in
// ldp.js (shared with the website); forms are in meeting.html, CSVs in all.html.

import "./ldp.js";   // column names, cash-book lines and checks shared with the website
// deno-lint-ignore no-explicit-any
const LDP = (globalThis as any).LDP;

// ─── Schema helpers ───────────────────────────────────────
type S = Record<string, unknown>;
const str: S = { type: "string" };
const int: S = { type: "integer" };
const num: S = { type: "number" };
const nullable = (s: S): S => ({ anyOf: [s, { type: "null" }] });
const obj = (properties: Record<string, S>): S => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
const arr = (items: S): S => ({ type: "array", items });

// ─── 1. Classify ──────────────────────────────────────────
export const CLASSIFY_PROMPT = `You are processing handwritten documents from SHG (Self-Help Group / स्वयं सहायता समूह)
meetings in rural Bihar, India. The documents are in Hindi and contain financial records.

Look at this image carefully and identify ALL document types visible. A single image may show
two pages side by side (an open book/register), and one page may hold more than one type.

Document types:
- meeting_attendance_table: the MEMBER TABLE of a meeting: one row per member with attendance and/or amounts.
  Either the top half of the printed sheet "लेन-देन प्रपत्र" (the LDP register; columns सदस्य का नाम, मांग,
  उपस्थिति, बचत, मूलधन वापसी, ब्याज, दंड शुल्क, अन्य, कुल, and on the right ऋण का उद्देश्य … for new loans),
  or a hand-drawn table in a notebook (e.g. उपस्थिति, पिछला बचत, आज का बचत, कुल बचत), or a simple numbered
  list of names of members present / with signatures or thumbprints (e.g. written below the minutes).
  A page with minutes AND such a name list has both types (give two entries with the same position).
- shg_cash_book: the bottom half of the printed sheet "लेन-देन प्रपत्र": "प्राप्ति एवं भुगतान (नकद)" and
  "प्राप्ति एवं भुगतान (बैंक)" with printed lines such as प्रारंभिक नकद शेष, सदस्यों द्वारा बचत, ब्याज भुगतान,
  अंतिम नकद शेष, कुल योग. A photo of the whole printed sheet therefore has BOTH meeting_attendance_table
  and shg_cash_book (give two entries with the same position).
- meeting_minutes: narrative meeting notes (कार्यवाही) with agenda, decisions, members present/absent count
- passbook_savings: individual member savings passbook
- cover_page, empty_template (printed form with no handwriting), other

ldp_photo says how this photo shows the printed sheet लेन-देन प्रपत्र. CMs are told to take TWO photos of
each sheet: one of the whole sheet, and one close-up of the member table at the top.
- whole_sheet: the whole sheet, i.e. the member table AND the cash book below it down to the bank
  section and its कुल योग rows.
- member_table_closeup: mainly the member table (from its headings to its "कुल (₹)" row); the bottom of
  the cash book (bank section, कुल योग rows) is not in the photo. It may show the first few lines of
  the cash book: ignore them. Then do NOT list shg_cash_book (it comes from the whole-sheet photo).
- none: not the printed sheet (notebook, minutes, other papers)

meeting_date is DD/MM/YYYY or null.

Also judge PHOTO QUALITY: could a careful person reliably read the handwritten names and numbers
on the meeting pages from this photo? Set readable=false only if important parts cannot be read
reliably. problem is the main reason (none if readable):
- blurry: out of focus or shaken
- cut_off: part of the table or totals is outside the photo. A member_table_closeup is MEANT to leave out
  the cash book: judge it only on the member table (cut_off only if member rows, the कुल row, or amount
  columns of the member table are missing).
- too_dark: too dark or underexposed
- glare: light reflection hides writing
- not_a_register: not a page from an SHG meeting register
- other: anything else (explain in note)
note is one short English sentence for the community mobiliser, e.g. "The right side of the table is cut off."
note_hi is the same sentence in simple Hindi (Devanagari).`;

export const CLASSIFY_SCHEMA = obj({
  photo_quality: obj({
    readable: { type: "boolean" },
    problem: { type: "string", enum: ["none", "blurry", "cut_off", "too_dark", "glare", "not_a_register", "other"] },
    note: str,
    note_hi: str,
  }),
  ldp_photo: { type: "string", enum: ["none", "whole_sheet", "member_table_closeup"] },
  pages: arr(obj({
    position: { type: "string", enum: ["left", "right", "full"] },
    type: {
      type: "string",
      enum: ["meeting_attendance_table", "shg_cash_book", "meeting_minutes", "passbook_savings",
             "cover_page", "empty_template", "other"],
    },
    meeting_date: nullable(str),
    meeting_number: nullable(int),
    notes: str,
  })),
});

// Blank cells come back as 0 / "" (not null) in the two LDP tables: structured outputs
// allow only a limited number of nullable fields per schema.
const COMMON = `
Handwriting: digits 1/4/7 and 5/6 are easily confused; read carefully. If a value is struck out and
rewritten, use the corrected value. Commas in amounts are thousands separators (12,500 = 12500).
For blank cells or dashes ("—", "-") use 0 for amounts and "" for text. Copy written totals exactly as
written, even if they do not add up (we check the arithmetic ourselves).
If you remain unsure about a value after re-reading, add its path to low_confidence_fields,
e.g. "meeting_date", "members[3].savings" or "lines[2].amount" (0-based index).`;

// ─── 2a. Member table (LDP sheet, notebook table or name list) ──
const MEMBER_KEYS = LDP.MEMBER_COLS.map((c: string[]) => c[0]);
export const ATTENDANCE_PROMPT = `Extract the MEMBER TABLE of this SHG meeting. If the photo shows several pages or a cash
book, use only the member table. It comes in one of three formats (register_format):

1. printed_sheet: the printed "लेन-देन प्रपत्र" (LDP register). Columns, left to right: क्र.सं., सदस्य का नाम,
   मांग (मूलधन, ब्याज) = amounts due this meeting, उपस्थिति, बचत (savings this meeting),
   मूलधन वापसी (principal repaid), ब्याज (interest paid), दंड शुल्क (penalty), अन्य (other),
   कुल (row total). Then the printed row "कुल (₹)" with the written column totals: copy it into totals_row.
   The rows are numbered 1-15 on the left: use these numbers to keep each amount on the right row
   (follow the printed lines across; do not shift amounts up or down a row).
   On the right half of the same rows is the NEW LOANS section (ऋण का उद्देश्य, किस्त की संख्या एवं किस्त की
   राशि / ऋण के प्रकार / ऋण की राशि / अन्य / कुल / ऋण लिये गये सदस्यों का हस्ताक्षर): one entry in new_loans for
   each row where a loan amount is written (member = the name on that row). Usually empty.
   Header: दिनांक (date), बैठक सं. (meeting number), ग्राम संगठन का नाम (VO name), पृष्ठ सं. (page number).
2. handwritten_table: a table ruled by hand in a notebook. Map each column to the matching key below
   ONLY if its meaning is clearly the same (पिछला बचत → previous_savings, आज का बचत → savings,
   कुल बचत / कुल जमा → total_savings, मूलधन / मू0 → principal_repaid, ब्याज → interest_paid, दंड → penalty).
   Any other amount column (e.g. VO सामान्य, HRF) goes in other_headings (Hindi heading as written) and
   its values in each member's other_amounts, in the same order. A written totals line goes in totals_row.
3. name_list: no table, only names of members (numbered or not), e.g. below the minutes.

columns_present lists the keys of the amount columns this page actually has (not attendance).
Keys: ${MEMBER_KEYS.join(", ")}.

ATTENDANCE (attendance_style says how the page shows it):
- pa_marks: a column with P / A (or प / अ). Use it.
- tick_cross: ✓ = "P", ✗ = "A". A tick that was later crossed out (a cross drawn over it) = "A",
  and add that member's attendance to low_confidence_fields.
- signature: a signature or thumbprint next to the name = "P"; nothing = "A".
- present_list: only the members present are written (e.g. numbers 1-12 with names against some of
  them): one entry per WRITTEN name with "P"; skip numbers with no name.
- none: attendance not shown: "".

Write meeting_date as DD/MM/YYYY (e.g. "14-9-26" → "14/09/2026").
MEMBERS: one entry per row that has a name, top to bottom. serial_number is the number written on the
row (0 if none). Give each name twice: name_hi exactly as written in Devanagari, and name transliterated
to Roman script. present_count in totals_row is the written attendance total (0 if none).
` + COMMON;

const amounts = Object.fromEntries(MEMBER_KEYS.map((k: string) => [k, num]));
export const ATTENDANCE_SCHEMA = obj({
  register_format: { type: "string", enum: ["printed_sheet", "handwritten_table", "name_list"] },
  attendance_style: { type: "string", enum: ["pa_marks", "tick_cross", "signature", "present_list", "none"] },
  meeting_date: nullable(str),
  meeting_number: nullable(int),
  vo_name_hi: str,
  register_page_number: int,
  low_confidence_fields: arr(str),
  columns_present: arr({ type: "string", enum: MEMBER_KEYS }),
  other_headings: arr(str),
  members: arr(obj({
    serial_number: int, name_hi: str, name: str,
    attendance: { type: "string", enum: ["P", "A", ""] },
    ...amounts,
    other_amounts: arr(num),
  })),
  totals_row: obj({ present_count: int, ...amounts, other_amounts: arr(num) }),
  new_loans: arr(obj({
    serial_number: int, member_name_hi: str, member_name: str, purpose_hi: str, purpose: str,
    instalments: int, instalment_amount: num, loan_type_hi: str, amount: num, other: num, total: num,
  })),
});

// ─── 2c. Cash / bank book (bottom half of the LDP sheet) ──
const LINE_CODES = LDP.LINES.map((l: string[]) => l[0]);
export const CASH_BOOK_PROMPT = `Extract the CASH AND BANK BOOK from the bottom half of this printed SHG sheet "लेन-देन प्रपत्र":
"प्राप्ति एवं भुगतान (नकद)" (cash: प्राप्ति = receipts on the left, भुगतान = payments on the right) and
"प्राप्ति एवं भुगतान (बैंक)" (bank: the same layout, below it).

Return one entry in lines for EVERY printed line that has an amount written in its राशि (₹) column,
with the code of that printed line from the list below. Skip lines with no amount. If a sub-line
(क, ख) has its own handwritten description and amount, give it its own entry with the parent line's code.
written_text_hi is any handwriting on the line besides the amount (e.g. a date "10-9-26" or a description),
"" if none. Do NOT include the कुल योग (grand total) rows as lines: put them in totals.

Bottom of each payments column: line 9 कुल भुगतान (cash) / 4 कुल भुगतान (bank) is the sum of the payment
lines ABOVE it, so it is blank when nothing was paid. The amount on अंतिम नकद शेष / अंतिम बैंक शेष is the
closing balance. CMs often write the closing balance and the कुल योग close together at the bottom right:
an amount there that equals the कुल योग is the closing balance (and the total), not कुल भुगतान. Only give
total_payments when a separate amount is clearly written on that line.

totals: the written कुल योग of each of the four columns (cash receipts, cash payments, bank receipts,
bank payments); 0 if blank. Ignore the cash box note count (बक्से की राशि), remarks and signatures.
Also give the sheet's दिनांक (date, DD/MM/YYYY) and बैठक सं. (meeting number) if they are in the photo.

Line codes (printed label → code):
${LDP.LINES.map((l: string[]) => `- ${l[1]} → ${l[0]}`).join("\n")}
` + COMMON;

export const CASH_BOOK_SCHEMA = obj({
  meeting_date: nullable(str),
  meeting_number: nullable(int),
  low_confidence_fields: arr(str),
  lines: arr(obj({ code: { type: "string", enum: LINE_CODES }, written_text_hi: str, amount: num })),
  totals: obj({ cash_receipts: num, cash_payments: num, bank_receipts: num, bank_payments: num }),
});

// ─── 2b. Meeting minutes (incl. loans) ────────────────────
export const MINUTES_PROMPT = `Extract data from this SHG (Self-Help Group) meeting minutes/narrative page.
If the photo shows two pages, use only the page that has the minutes.

This page contains meeting minutes written in Hindi. Extract:
1. Meeting metadata (date, number, attendance count)
2. Agenda items discussed: agenda_items_hi in Hindi (Devanagari, as written), and the same
   items translated to English in agenda_items (same order, same count)
3. Financial summary at the bottom (usually पिछला/पारम्भिक बचत, आज का बचत/योगदान, कुल/अंतिम)
4. Any loan transactions mentioned (member, amount, lender institution if mentioned, other details)

IMPORTANT — handwriting ambiguities to watch for:
- Dates: digits 1/4/7 and 5/6 are often confused in handwritten Hindi. Read carefully.
- Financial summary: check that opening_savings + today_collection = closing_balance.
  If they don't match, re-examine — you may have misread a digit.
- If you remain unsure about a value after re-reading, add the field to low_confidence_fields,
  using paths like "meeting_date", "financial_summary.closing_balance" or
  "loan_transactions[0].amount" (0-based index).

Write meeting_date as DD/MM/YYYY. Give every person's name twice: member_name_hi in Devanagari
exactly as written, and member_name transliterated to Roman script. Loan notes likewise: notes_hi
in Hindi, notes in English.
raw_notes is a brief English summary of the main discussion points; raw_notes_hi is the same
summary in simple Hindi (Devanagari). Use null for anything not present.`;

export const MINUTES_SCHEMA = obj({
  meeting_date: nullable(str),
  meeting_number: nullable(int),
  low_confidence_fields: arr(str),
  members_present: nullable(int),
  members_absent: nullable(int),
  agenda_items: arr(str),
  agenda_items_hi: arr(str),
  financial_summary: obj({
    opening_savings: nullable(num),
    today_collection: nullable(num),
    closing_balance: nullable(num),
  }),
  loan_transactions: arr(obj({
    member_name: str,
    member_name_hi: str,
    amount: nullable(num),
    lender: nullable(str),
    notes: nullable(str),
    notes_hi: nullable(str),
  })),
  raw_notes: nullable(str),
  raw_notes_hi: nullable(str),
});

// ─── Arithmetic checks (same rules as the website; stored in English) ──
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// deno-lint-ignore no-explicit-any
export function computeFlags(type: string, data: any): string[] {
  if (type === "meeting_attendance_table") return LDP.memberChecks(data).map((f: string[]) => f[1]);
  if (type === "shg_cash_book") return LDP.cashChecks(data).map((f: string[]) => f[1]);
  const flags: string[] = [];
  if (type === "meeting_minutes") {
    const f = data.financial_summary ?? {};
    const { opening_savings: o, today_collection: t, closing_balance: c } = f;
    if (isNum(o) && isNum(t) && isNum(c) && o + t !== c) {
      flags.push(`financial: ${o}+${t}=${o + t} ≠ closing ${c}`);
    }
  }
  return flags;
}
