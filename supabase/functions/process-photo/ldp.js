// SHG member table + LDP register (printed लेन-देन प्रपत्र): column names, cash-book lines
// and arithmetic checks. ONE copy, used by both sides:
//   - the process-photo function:  import "./ldp.js"   (prompts + flags saved with each record)
//   - the website:  <script src="supabase/functions/process-photo/ldp.js">  (forms, warnings, CSVs)
// Plain script (no import/export) so it runs in both; everything is on globalThis.LDP.
// Checks return [[hindi, english], ...]; the server stores the English text.
(function () {
  // Amount columns of a member table: [key, Hindi heading, English]
  const MEMBER_COLS = [
    ['demand_principal', 'मांग: मूलधन', 'Due: principal'],
    ['demand_interest', 'मांग: ब्याज', 'Due: interest'],
    ['previous_savings', 'पिछला बचत', 'Previous savings'],
    ['savings', 'बचत', 'Savings'],
    ['total_savings', 'कुल बचत', 'Total savings'],
    ['principal_repaid', 'मूलधन वापसी', 'Principal repaid'],
    ['interest_paid', 'ब्याज', 'Interest paid'],
    ['penalty', 'दंड शुल्क', 'Penalty'],
    ['other', 'अन्य', 'Other'],
    ['row_total', 'कुल', 'Row total'],
  ];
  // Paid at this meeting: these (and any extra notebook columns) add up to the row total.
  const PAY_COLS = ['savings', 'principal_repaid', 'interest_paid', 'penalty', 'other'];

  // Printed lines of the cash / bank book: [code, Hindi label, English]
  const LINES = [
    ['cash_in.opening_balance', 'प्रारंभिक नकद शेष', 'Opening cash balance'],
    ['cash_in.member_savings', 'सदस्यों द्वारा बचत', 'Savings by members'],
    ['cash_in.member_loan_principal', 'सदस्य ऋण (मूलधन वापसी)', 'Member loan principal repaid'],
    ['cash_in.member_loan_interest', 'सदस्य ऋण पर ब्याज प्राप्ति', 'Interest on member loans'],
    ['cash_in.penalty_income', 'दंड शुल्क आय', 'Penalty income'],
    ['cash_in.institutional_fee', 'संस्थागत शुल्क आय', 'Institutional fee income'],
    ['cash_in.other_receipts', 'अन्य प्राप्तियां (VO सदस्यता शुल्क/अंशपूंजी/HRF बचत/बीमा प्रीमियम/अन्य)', 'Other receipts'],
    ['cash_in.bank_loan', 'नकद ऋण प्राप्ति: बैंक ऋण', 'Loan received: bank'],
    ['cash_in.vo_cif_loan', 'नकद ऋण प्राप्ति: VO-CIF ऋण', 'Loan received: VO-CIF'],
    ['cash_in.revolving_fund', 'परिक्रमी निधि (RF)', 'Revolving fund'],
    ['cash_in.vo_general_loan', 'VO-सामान्य ऋण', 'Loan received: VO general'],
    ['cash_in.grant', 'अनुदान प्राप्ति', 'Grant received'],
    ['cash_in.bank_withdrawal', 'बैंक से निकासी', 'Withdrawn from bank'],
    ['cash_out.bank_loan_interest', 'बैंक ऋण पर ब्याज भुगतान', 'Interest paid: bank loan'],
    ['cash_out.vo_cif_interest', 'VO-CIF ऋण पर ब्याज भुगतान', 'Interest paid: VO-CIF'],
    ['cash_out.vo_general_interest', 'VO-सामान्य ऋण पर ब्याज भुगतान', 'Interest paid: VO general'],
    ['cash_out.bank_loan_principal', 'बैंक ऋण पर मूलधन वापसी', 'Principal repaid: bank loan'],
    ['cash_out.vo_cif_principal', 'VO-CIF ऋण पर मूलधन वापसी', 'Principal repaid: VO-CIF'],
    ['cash_out.vo_general_principal', 'VO-सामान्य ऋण पर मूलधन वापसी', 'Principal repaid: VO general'],
    ['cash_out.group_expenses', 'समूह खर्च (परिवहन, मीटिंग, लेखन सामग्री, लेखापाल का मानदेय) अन्य', 'Group expenses'],
    ['cash_out.penalty_expense', 'दंड व्यय', 'Penalty paid'],
    ['cash_out.other_payments', 'अन्य (VO सदस्यता शुल्क, VO अंश पूंजी, HRF, बीमा प्रीमियम …)', 'Other payments'],
    ['cash_out.loans_to_members', 'सदस्य को ऋण', 'Loans to members'],
    ['cash_out.bank_deposit', 'बैंक जमा', 'Deposited in bank'],
    ['cash_out.vo_deposit', 'VO जमा', 'Deposited with VO'],
    ['cash_out.total_payments', 'कुल भुगतान', 'Total payments'],
    ['cash_out.closing_balance', 'अंतिम नकद शेष', 'Closing cash balance'],
    ['bank_in.opening_balance', 'प्रारंभिक बैंक शेष', 'Opening bank balance'],
    ['bank_in.cheque_deposit', 'चेक/ड्राफ्ट जमा', 'Cheque/draft deposited'],
    ['bank_in.bank_loan', 'बैंक ऋण', 'Bank loan'],
    ['bank_in.vo_cif_loan', 'VO-CIF ऋण', 'VO-CIF loan'],
    ['bank_in.revolving_fund', 'परिक्रमी निधि (RF)', 'Revolving fund'],
    ['bank_in.vo_general_loan', 'VO-सामान्य ऋण', 'VO general loan'],
    ['bank_in.grant', 'अनुदान प्राप्ति', 'Grant received'],
    ['bank_in.cash_deposit', 'नकद जमा', 'Cash deposited'],
    ['bank_in.savings_interest', 'बचत खाते पर ब्याज', 'Interest on savings account'],
    ['bank_out.cash_withdrawal', 'नकद निकासी', 'Cash withdrawn'],
    ['bank_out.bank_loan_principal', 'चेक द्वारा: बैंक ऋण पर मूलधन वापसी', 'By cheque: bank loan principal'],
    ['bank_out.vo_cif_principal', 'चेक द्वारा: VO-CIF ऋण पर मूलधन वापसी', 'By cheque: VO-CIF principal'],
    ['bank_out.vo_general_principal', 'चेक द्वारा: VO-सामान्य ऋण पर मूलधन वापसी', 'By cheque: VO general principal'],
    ['bank_out.interest_or_other', 'ऋण पर ब्याज / अन्य', 'Loan interest / other'],
    ['bank_out.bank_charges', 'बैंक चार्ज', 'Bank charges'],
    ['bank_out.total_payments', 'कुल भुगतान', 'Total payments'],
    ['bank_out.closing_balance', 'अंतिम बैंक शेष', 'Closing bank balance'],
  ];
  // The four columns of the cash book: [line prefix, totals key, Hindi, English]
  const SECTIONS = [
    ['cash_in', 'cash_receipts', 'नकद — प्राप्ति', 'Cash — receipts'],
    ['cash_out', 'cash_payments', 'नकद — भुगतान', 'Cash — payments'],
    ['bank_in', 'bank_receipts', 'बैंक — प्राप्ति', 'Bank — receipts'],
    ['bank_out', 'bank_payments', 'बैंक — भुगतान', 'Bank — payments'],
  ];
  const lineLabel = code => LINES.find(l => l[0] === code) || [code, code, code];

  const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);   // typed text counts as 0
  const near = (a, b) => Math.abs(a - b) < 0.01;
  const r2 = x => Math.round(x * 100) / 100;
  const sum = a => r2(a.reduce((s, x) => s + n(x), 0));

  // Records saved before 9 Dec 2026 used an older member-table format (attendance and
  // savings only, blanks as null). Convert them so forms, checks and CSVs see one format.
  function normalizeMember(d) {
    if (!d || d.register_format) return d;
    const old = d.members || [];
    const has = k => old.some(m => m[k] !== null && m[k] !== undefined && m[k] !== '');
    const columns_present = [['previous_savings', 'previous_savings'], ['savings', 'today_savings'], ['total_savings', 'total_savings']]
      .filter(([, k]) => has(k)).map(([key]) => key);
    const zero = () => Object.fromEntries(MEMBER_COLS.map(([k]) => [k, 0]));
    const s = d.summary || {};
    // A page with no amount in any row (e.g. a signature page) is a list of names, not a savings table.
    const money = old.some(m => ['previous_savings', 'today_savings', 'total_savings'].some(k => Number(m[k]) > 0));
    return {
      register_format: money ? 'handwritten_table' : 'name_list',
      attendance_style: money ? 'pa_marks' : 'present_list',
      meeting_date: d.meeting_date ?? null, meeting_number: d.meeting_number ?? null,
      vo_name_hi: '', register_page_number: 0,
      low_confidence_fields: (d.low_confidence_fields || []).map(f => f.replace('.today_savings', '.savings')),
      columns_present, other_headings: [],
      members: old.map(m => ({
        ...zero(), serial_number: m.serial_number ?? 0, name_hi: m.name_hi || '', name: m.name || '',
        attendance: m.attendance || '',
        previous_savings: m.previous_savings ?? 0, savings: m.today_savings ?? 0, total_savings: m.total_savings ?? 0,
        other_amounts: [],
      })),
      totals_row: { ...zero(), present_count: s.total_present ?? 0, savings: s.total_today_collection ?? 0,
        total_savings: s.total_cumulative ?? 0, other_amounts: [] },
      new_loans: [], photo_view: 'none',
    };
  }

  const who = m => [`${m.serial_number || ''} ${m.name_hi || m.name || '?'}`.trim(), `${m.serial_number || ''} ${m.name || m.name_hi || '?'}`.trim()];
  const rowParts = m => sum([...PAY_COLS.map(k => m[k]), ...(m.other_amounts || [])]);
  // Row problems (for red rows): row total ≠ parts, or previous + savings ≠ total savings
  function memberRowBad(d, m) {
    const cols = new Set(d.columns_present || []);
    if (cols.has('row_total') && n(m.row_total) && !near(rowParts(m), n(m.row_total))) return true;
    if (cols.has('previous_savings') && cols.has('savings') && cols.has('total_savings') && n(m.total_savings)
        && !near(n(m.previous_savings) + n(m.savings), n(m.total_savings))) return true;
    return false;
  }

  function memberChecks(d) {
    const out = [], ms = d.members || [], cols = new Set(d.columns_present || []), tot = d.totals_row || {};
    for (const m of ms) {
      const [hi, en] = who(m);
      if (cols.has('row_total') && n(m.row_total) && !near(rowParts(m), n(m.row_total))) {
        out.push([`${hi}: जोड़ ${rowParts(m)}, पर कुल ${m.row_total} लिखा है`,
                  `${en}: parts add to ${rowParts(m)}, row total says ${m.row_total}`]);
      }
      if (cols.has('previous_savings') && cols.has('savings') && cols.has('total_savings') && n(m.total_savings)) {
        const s = r2(n(m.previous_savings) + n(m.savings));
        if (!near(s, n(m.total_savings))) {
          out.push([`${hi}: ${n(m.previous_savings)} + ${n(m.savings)} = ${s}, पर कुल बचत ${m.total_savings} लिखी है`,
                    `${en}: ${n(m.previous_savings)} + ${n(m.savings)} = ${s}, but total savings says ${m.total_savings}`]);
        }
      }
    }
    for (const [k, hi, en] of MEMBER_COLS) {
      if (!cols.has(k) || !n(tot[k])) continue;
      const s = sum(ms.map(m => m[k]));
      if (!near(s, n(tot[k]))) {
        out.push([`कॉलम "${hi}": पंक्तियों का जोड़ ${s}, पर नीचे ${tot[k]} लिखा है`,
                  `Column "${en}": rows add to ${s}, totals row says ${tot[k]}`]);
      }
    }
    (d.other_headings || []).forEach((h, i) => {
      const t = n((tot.other_amounts || [])[i]);
      const s = sum(ms.map(m => (m.other_amounts || [])[i]));
      if (t && !near(s, t)) out.push([`कॉलम "${h}": पंक्तियों का जोड़ ${s}, पर नीचे ${t} लिखा है`, `Column "${h}": rows add to ${s}, totals row says ${t}`]);
    });
    const p = ms.filter(m => m.attendance === 'P').length;
    if (n(tot.present_count) && n(tot.present_count) !== p) {
      out.push([`उपस्थिति: ${p} सदस्य P हैं, पर नीचे ${tot.present_count} लिखा है`,
                `Attendance: ${p} marked P, but the totals row says ${tot.present_count}`]);
    }
    return out;
  }

  const get = (d, code) => sum((d.lines || []).filter(l => l.code === code).map(l => l.amount));
  // Sum of one column of the cash book. Payments include the closing balance (that is how
  // the कुल योग is written) but not the कुल भुगतान line, which repeats the payments.
  const sectionSum = (d, prefix) => sum((d.lines || [])
    .filter(l => String(l.code).startsWith(prefix + '.') && l.code !== prefix + '.total_payments').map(l => l.amount));

  function cashChecks(d) {
    const out = [], t = d.totals || {};
    for (const [prefix, key, hi, en] of SECTIONS) {
      const s = sectionSum(d, prefix);
      if (n(t[key]) && !near(s, n(t[key]))) {
        out.push([`${hi}: पंक्तियों का जोड़ ${s}, पर कुल योग ${t[key]} लिखा है`, `${en}: lines add to ${s}, but the कुल योग says ${t[key]}`]);
      }
    }
    for (const [acct, hi, en, a, b] of [['cash', 'नकद', 'Cash', 'cash_receipts', 'cash_payments'], ['bank', 'बैंक', 'Bank', 'bank_receipts', 'bank_payments']]) {
      if (n(t[a]) && n(t[b]) && !near(n(t[a]), n(t[b]))) {
        out.push([`${hi}: प्राप्ति का कुल योग ${t[a]}, पर भुगतान का कुल योग ${t[b]}`, `${en}: receipts total ${t[a]} ≠ payments total ${t[b]}`]);
      }
      const prefix = acct + '_out', tp = get(d, prefix + '.total_payments');
      const s = sum((d.lines || []).filter(l => String(l.code).startsWith(prefix + '.')
        && l.code !== prefix + '.total_payments' && l.code !== prefix + '.closing_balance').map(l => l.amount));
      if (tp && s && !near(s, tp)) {
        out.push([`${hi} कुल भुगतान: पंक्तियों का जोड़ ${s}, पर ${tp} लिखा है`, `${en} total payments: lines add to ${s}, but it says ${tp}`]);
      }
    }
    return out;
  }

  // Cash book against the member table of the same sheet.
  function crossChecks(mt, cb) {
    const out = [], ms = mt.members || [];
    const pairs = [['cash_in.member_savings', 'savings'], ['cash_in.member_loan_principal', 'principal_repaid'],
                   ['cash_in.member_loan_interest', 'interest_paid'], ['cash_in.penalty_income', 'penalty']];
    for (const [code, col] of pairs) {
      const a = get(cb, code), b = sum(ms.map(m => m[col]));
      if ((a || b) && !near(a, b)) {
        const [, lhi, len] = lineLabel(code), [, chi, cen] = MEMBER_COLS.find(c => c[0] === col);
        out.push([`बही में "${lhi}" = ${a}, पर सदस्य तालिका में "${chi}" का जोड़ ${b}`,
                  `Cash book "${len}" = ${a}, but the member table's "${cen}" adds to ${b}`]);
      }
    }
    const a = get(cb, 'cash_out.loans_to_members'), b = sum((mt.new_loans || []).map(l => l.amount));
    if ((a || b) && !near(a, b)) {
      out.push([`बही में "सदस्य को ऋण" = ${a}, पर नए ऋणों का जोड़ ${b}`, `Cash book "Loans to members" = ${a}, but the new loans add to ${b}`]);
    }
    return out;
  }

  globalThis.LDP = { MEMBER_COLS, PAY_COLS, LINES, SECTIONS, lineLabel, normalizeMember, memberChecks, memberRowBad,
    cashChecks, crossChecks, sectionSum, sum };
})();
