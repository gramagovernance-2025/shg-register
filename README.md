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
| `all.html` | All meetings, totals (incl. API tokens and estimated cost), CSV downloads |
| `config.js` | Supabase project address + public key + shared CM login email |
| `app.js`, `style.css`, `partners_logo.jpg` | Shared code, styling, logos |
| `supabase/schema.sql` | Database tables, security rules, photo storage. Run once. |
| `supabase/functions/process-photo/` | Reads a photo with Claude (`index.ts`) using the prompts/columns in `prompts.ts` |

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
Edit the prompt + schema in `supabase/functions/process-photo/prompts.ts` (then redeploy, step 4),
and the matching form fields in `meeting.html` and CSV columns in `all.html`.

## Notes
- Photos are read in parallel (each photo is a separate function run), so a demo burst is limited only
  by the Anthropic account's rate limit. Busy errors show "please tap Retry".
- The function answers immediately and keeps reading in the background, so CMs can close the page.
- Photos are in a **private** storage bucket; pages show them through short-lived links.
- Anyone with the shared CM password can see all meetings (same as the Python prototype).
