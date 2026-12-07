// Prompts, output formats and arithmetic checks for SHG meeting records.
// Ported from 1_Data_Entry_Pitch/shg_transcribe.py. The output format is now
// enforced by Claude's structured outputs (the reply always matches the schema).
// To add/remove a column: change the schema + prompt here AND the form/CSV in
// the website (app.js).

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
two pages side by side (an open book/register).

Document types:
- passbook_savings: Individual member savings ledger with date-wise entries, cumulative savings (संचयी बचत)
- meeting_attendance_table: Table with member list, attendance (P/A), previous savings, today's savings, total savings per row.
  ALSO use this type for a simple numbered list of names of members present (no amounts), e.g. written below the minutes.
  A page with minutes AND such a name list has both types (give two entries with the same position).
- meeting_minutes: Narrative meeting notes with agenda, members present/absent count, financial summary (पिछला बचत, आज का बचत, कुल), and any loans
- cover_page: Book cover or instructions page
- empty_template: Blank printed form with no handwritten data
- other: Anything else

meeting_date is DD/MM/YYYY or null.

Also judge PHOTO QUALITY: could a careful person reliably read the handwritten names and numbers
on the meeting pages from this photo? Set readable=false only if important parts cannot be read
reliably. problem is the main reason (none if readable):
- blurry: out of focus or shaken
- cut_off: part of the table or totals is outside the photo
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
  pages: arr(obj({
    position: { type: "string", enum: ["left", "right", "full"] },
    type: {
      type: "string",
      enum: ["passbook_savings", "meeting_attendance_table", "meeting_minutes", "cover_page", "empty_template", "other"],
    },
    meeting_date: nullable(str),
    meeting_number: nullable(int),
    notes: str,
  })),
});

// ─── 2a. Attendance table ─────────────────────────────────
export const ATTENDANCE_PROMPT = `Extract the member attendance and savings table from this SHG meeting register page.
If the photo shows two pages, use only the page that has the attendance table.

The table has these columns (some may vary):
- क्र.सं. / सदस्यक्रमांक = Serial number
- सदस्यकानाम / सदस्यों के नाम = Member name
- उपस्थिति / P or A = Attendance (P=Present, A=Absent)
- पिछला बचत = Previous/opening savings balance
- आज का बचत = Today's savings contribution
- कुल बचत = Total cumulative savings
- हस्ताक्षर = Signature

IMPORTANT — handwriting ambiguities to watch for:
- Dates: digits 1/4/7 and 5/6 are often confused. Read the date carefully.
- Numbers: verify that previous_savings + today_savings = total_savings for each row.
  If they don't add up, re-examine — you may have misread a digit.
- If you remain unsure about a value after re-reading, add the field to low_confidence_fields,
  using paths like "meeting_date" or "members[3].today_savings" (0-based index).

SIMPLE ATTENDANCE LIST: some SHGs write no table, only a numbered list (e.g. 1 to 14) with names written
against some numbers: the named members are the ones present. Then return one entry per WRITTEN name with
attendance "P", its number as serial_number (a name written between two numbers belongs to the nearer one;
mark serial_number unsure if it is unclear), and previous/today/total savings null. Skip numbers with no name
(we don't know who they are). Set summary.total_present to the number of names.

Write meeting_date as DD/MM/YYYY. For each member give the name twice:
- name_hi: exactly as written in the register, in Devanagari (e.g., राखी देवी)
- name: transliterated to Roman script (e.g., Rakhi Devi)
Extract every row that has a name. Use null for anything not present.`;

export const ATTENDANCE_SCHEMA = obj({
  meeting_date: nullable(str),
  meeting_number: nullable(int),
  low_confidence_fields: arr(str),
  total_members_in_table: nullable(int),
  members: arr(obj({
    serial_number: nullable(int),
    name: str,
    name_hi: str,
    attendance: nullable({ type: "string", enum: ["P", "A"] }),
    previous_savings: nullable(num),
    today_savings: nullable(num),
    total_savings: nullable(num),
  })),
  summary: obj({
    total_present: nullable(int),
    total_today_collection: nullable(num),
    total_cumulative: nullable(num),
  }),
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

// ─── Arithmetic checks (same rules as the website) ────────
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// deno-lint-ignore no-explicit-any
export function computeFlags(type: string, data: any): string[] {
  const flags: string[] = [];
  if (type === "meeting_attendance_table") {
    for (const m of data.members ?? []) {
      const { previous_savings: p, today_savings: t, total_savings: tot } = m;
      if (isNum(p) && isNum(t) && isNum(tot) && p + t !== tot) {
        flags.push(`${m.name ?? "unknown"}: ${p}+${t}=${p + t} ≠ total ${tot}`);
      }
    }
  } else if (type === "meeting_minutes") {
    const f = data.financial_summary ?? {};
    const { opening_savings: o, today_collection: t, closing_balance: c } = f;
    if (isNum(o) && isNum(t) && isNum(c) && o + t !== c) {
      flags.push(`financial: ${o}+${t}=${o + t} ≠ closing ${c}`);
    }
  }
  return flags;
}
