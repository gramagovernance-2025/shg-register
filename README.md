# SHG Register App — Supabase version

**Live site: https://gramagovernance.com/shg-register/** (code: github.com/gramagovernance-2025/shg-register)

Same app as `1_App_Prototype` (Python), rebuilt the way SACCI is built:
**website on GitHub Pages + Supabase** (login, database, photo storage, and a
function that reads photos with Claude). No server to rent.

## What's in this folder

| File | What it does |
|---|---|
| `login.html` | Login. CMs type only the shared password; "Team login" adds an email field for team accounts |
| `index.html` | New meeting: details + photos (camera/gallery), shrunk on the phone, uploaded to Supabase |
| `meeting.html` | Results for one meeting: photos, editable tables, yellow = unsure, red = totals don't add up, Save/Retry |
| `mine.html` | "My meetings": every meeting sent from this phone, with what is still to check |
| `all.html` | All meetings, totals (incl. API tokens and estimated cost), CSV downloads |
| `config.js` | Supabase project address + public key + shared CM login email |
| `app.js`, `style.css`, `partners_logo.jpg` | Shared code, styling, logos |
| `supabase/schema.sql` | Database tables, security rules, photo storage. Run once. |
| `supabase/functions/process-photo/` | Reads a photo with Claude (`index.ts`) using the prompts/columns in `prompts.ts` |
| `supabase/functions/process-photo/ldp.js` | Member-table columns, LDP cash-book lines and all arithmetic checks — ONE copy, used by the function and the website |

## One-time setup

**1. Database** — Supabase → SQL Editor → New query → paste all of `supabase/schema.sql` → Run.

**2. Users** — Supabase → Authentication → Users → Add user → Create new user (tick *Auto Confirm User*):
- the shared CM account: email `cm@shg-register.app` (must match `CM_LOGIN_EMAIL` in `config.js`) and the password CMs will use
- one account per team member (your real email)

Then in SQL Editor, give each a role (copy each User UID from the Users list):
```sql
insert into profiles (id, name, role) values
  ('<UID of cm@shg-register.app>', 'CM (shared)', 'cm'),
  ('<your UID>', 'Your name', 'admin');
```

**3. Claude API key** — Supabase → Edge Functions → Secrets → add `ANTHROPIC_API_KEY` = your key.
(Optional: `CLAUDE_MODEL` = `claude-sonnet-5-5` to use the cheaper model; default is `claude-opus-5-5`.)

**4. Upload the photo-reading function** (Terminal, in this folder):
```
supabase login
supabase functions deploy process-photo --project-ref vytqfopsgczcndznyddy --no-verify-jwt --use-api
```
`--no-verify-jwt` is intended: the function checks the caller's login itself (same as SACCI).

**5. Website** — this folder is the GitHub repository `gramagovernance-2025/shg-register` (public), published with
GitHub Pages (main branch, root). Every `git push` updates the live site within a minute or two.

To try it on the laptop before GitHub: in this folder run `python3 -m http.server 8090` and open
http://localhost:8090/login.html (it talks to the real Supabase project).

## Changing columns
Member-table columns and cash-book lines are listed in `supabase/functions/process-photo/ldp.js`
(prompts, forms, checks and CSVs all read them from there). Other prompt changes: `prompts.ts`.
After a change: redeploy the function (step 4) AND push the website.

## LDP register (printed लेन-देन प्रपत्र), from 9 Dec 2026
- A whole-sheet photo gives two tables: the member table and the cash / bank book.
- CMs also take a close-up of the member table. The classifier marks it (`photo_view =
  member_table_closeup`); the website then uses the close-up's member table and hides the one
  from the whole-sheet photo (also in CSVs). Cells the two photos read differently are yellow.
- If there is no close-up, the meeting page asks for one.
- Records saved before 9 Dec (older member-table format) are converted on the fly (`normalizeMember`).
  A page with no amount in any row is treated as a name list.

## Repeats and signature pages, from 10 Dec 2026
- **Same meeting sent twice:** on "नई बैठक", if this phone already sent the same VO + SHG (or CLF) +
  meeting date (ignoring capitals, spaces, punctuation), the CM chooses: add the photos to that meeting,
  replace it (the old one is hidden like "बैठक हटाएँ"), or send as a different meeting. Only this phone's
  meetings are checked. The team page marks repeats from any phone (🔁) and counts them.
- **Signature / name-list pages:** in the attendance CSV, a list page's members are joined to the savings
  table of the same meeting by S.No. (or by name if there is no S.No.), so members are not counted twice.
  New columns: `sources`, `list_photo_no`, `name_on_list_page`, `list_name_matches`, `attendance_on_list_page`;
  `row_type = list_only` for list members with no matching row. On the meeting page the CM can mark a page
  as a list page, or say it is the savings table after all (`data.page_role`).

## Notes
- Photos are read in parallel (each photo is a separate function run), so a demo burst is limited only
  by the Anthropic account's rate limit. Busy errors show "please tap Retry".
- The function answers immediately and keeps reading in the background, so CMs can close the page.
- Photos are in a **private** storage bucket; pages show them through short-lived links.
- Anyone with the shared CM password can see all meetings (same as the Python prototype).
