// Reads one uploaded register photo with Claude and saves the extracted records.
// SHG meetings: member table and/or meeting minutes (incl. loans). The printed LDP sheet
// (लेन-देन प्रपत्र) gives two tables from one photo: the member table and the cash / bank book.
// A close-up photo of the member table is marked as such; the website then uses it instead of
// the member table read from the whole-sheet photo.
// CLF meetings: VO attendance, minutes/agenda, loan repayments from VOs. A CLF's
// VO list is drafted from its first attendance pages, confirmed once by the MBK,
// and then used to name the rows of every loan page.
//
// Called by the website right after a photo is uploaded (and by "Retry").
// It answers immediately (202) and keeps working in the background, so the
// CM can close their phone and the reading still finishes.
//
// Callers: team accounts (any photo) or phones signed in anonymously (own meetings only).
// Secrets needed (Supabase → Edge Functions → Secrets): ANTHROPIC_API_KEY.
// Optional: CLAUDE_MODEL (default claude-opus-5-5).
// Deploy with --no-verify-jwt: the caller's login is checked below instead.
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import {
  ATTENDANCE_PROMPT, ATTENDANCE_SCHEMA, CASH_BOOK_PROMPT, CASH_BOOK_SCHEMA, CLASSIFY_PROMPT, CLASSIFY_SCHEMA,
  computeFlags, MINUTES_PROMPT, MINUTES_SCHEMA,
} from "./prompts.ts";
import {
  CLF_ATTENDANCE_PROMPT, CLF_ATTENDANCE_SCHEMA, CLF_CLASSIFY_PROMPT, CLF_CLASSIFY_SCHEMA,
  CLF_LOAN_SCHEMA, CLF_MINUTES_PROMPT, CLF_MINUTES_SCHEMA, clfFlags, loanPrompt, type Vo,
} from "./prompts_clf.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODEL = Deno.env.get("CLAUDE_MODEL") ?? "claude-opus-5-5";
const BUCKET = "register-photos";
const STALE_MS = 5 * 60 * 1000; // a "processing" photo older than this may be retried
const DAILY_LIMIT = 100;        // photos a phone (no login) may have read per 24 hours

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Extract = Record<string, { prompt: string; schema: Record<string, unknown> }>;
const EXTRACT_SHG: Extract = {
  meeting_attendance_table: { prompt: ATTENDANCE_PROMPT, schema: ATTENDANCE_SCHEMA },
  meeting_minutes: { prompt: MINUTES_PROMPT, schema: MINUTES_SCHEMA },
  shg_cash_book: { prompt: CASH_BOOK_PROMPT, schema: CASH_BOOK_SCHEMA },
};
function extractClf(voList: Vo[] | null): Extract {
  return {
    clf_attendance: { prompt: CLF_ATTENDANCE_PROMPT, schema: CLF_ATTENDANCE_SCHEMA },
    clf_minutes: { prompt: CLF_MINUTES_PROMPT, schema: CLF_MINUTES_SCHEMA },
    clf_loan_repayment: { prompt: loanPrompt(voList), schema: CLF_LOAN_SCHEMA },
  };
}
const flagsFor = (type: string, data: unknown) => type.startsWith("clf_") ? clfFlags(type, data) : computeFlags(type, data);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

type Usage = { input: number; output: number };

async function askClaude(
  client: Anthropic, image: { data: string; mediaType: string },
  prompt: string, schema: Record<string, unknown>, usage: Usage,
): Promise<Record<string, unknown>> {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    // If the model declines for policy reasons, the API retries on a
    // server-chosen fallback model within the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { format: { type: "json_schema", schema } },
    messages: [{
      role: "user",
      content: [
        // deno-lint-ignore no-explicit-any
        { type: "image", source: { type: "base64", media_type: image.mediaType as any, data: image.data } },
        { type: "text", text: prompt },
      ],
    }],
  });
  usage.input += response.usage.input_tokens ?? 0;
  usage.output += response.usage.output_tokens ?? 0;
  if (response.stop_reason === "refusal") throw new Error("The model declined to read this image");
  if (response.stop_reason === "max_tokens") throw new Error("Output was cut off (page too long)");
  const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  return JSON.parse(text);
}

function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "Too many photos at once — please tap Retry in a minute";
  if (err instanceof Anthropic.AuthenticationError) return "API key problem — contact the team";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the reading service — please tap Retry";
  if (err instanceof Anthropic.APIError && err.status === 400 && /credit/i.test(err.message)) {
    return "API credits used up — contact the team";
  }
  return (err instanceof Error ? err.message : String(err)).slice(0, 300);
}

// deno-lint-ignore no-explicit-any
async function processPhoto(admin: any, photo: any, meeting: { level?: string; clf_id?: string | null }) {
  const usage: Usage = { input: 0, output: 0 };
  try {
    // CLF meeting: use the CLF prompts, and the CLF's VO list once it is confirmed.
    const isClf = meeting.level === "clf";
    let clf: { id: string; vo_list: Vo[]; vo_list_confirmed: boolean } | null = null;
    if (isClf && meeting.clf_id) {
      const { data } = await admin.from("clfs").select("id, vo_list, vo_list_confirmed").eq("id", meeting.clf_id).maybeSingle();
      clf = data;
    }
    const confirmedList = clf?.vo_list_confirmed && clf.vo_list?.length ? clf.vo_list : null;
    const EXTRACT = isClf ? extractClf(confirmedList) : EXTRACT_SHG;

    const { data: blob, error: dlErr } = await admin.storage.from(BUCKET).download(photo.storage_path);
    if (dlErr || !blob) throw new Error("Could not open the photo in storage");
    const image = {
      data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
      mediaType: blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg",
    };

    const client = new Anthropic({ maxRetries: 4 });  // reads ANTHROPIC_API_KEY

    // 1. What is on this photo? (a two-page spread may hold minutes + attendance)
    const seen = isClf
      ? await askClaude(client, image, CLF_CLASSIFY_PROMPT, CLF_CLASSIFY_SCHEMA, usage)
      : await askClaude(client, image, CLASSIFY_PROMPT, CLASSIFY_SCHEMA, usage);
    // deno-lint-ignore no-explicit-any
    const pages = (seen.pages as any[]) ?? [];
    let types = [...new Set(pages.map((p) => p.type))].filter((t) => t in EXTRACT);
    // LDP sheet: a close-up of the member table gives no cash book (that comes from the whole-sheet photo).
    const ldpPhoto = isClf ? "none" : String(seen.ldp_photo ?? "none");
    if (ldpPhoto === "member_table_closeup") types = types.filter((t) => t !== "shg_cash_book");

    // Unreadable photo, or no meeting page on it: ask for a retake and skip
    // the (more expensive) extraction.
    // deno-lint-ignore no-explicit-any
    const quality = (seen.photo_quality as any) ?? { readable: true, problem: "none", note: "" };
    if (!quality.readable || !types.length) {
      const problem = !types.length && quality.readable ? "not_a_register" : quality.problem;
      await admin.from("photos").update({
        status: "retake", error: JSON.stringify({ problem, note: quality.note || "", note_hi: quality.note_hi || "" }), pages, model: MODEL,
        input_tokens: usage.input, output_tokens: usage.output, processed_at: new Date().toISOString(),
      }).eq("id", photo.id);
      return;
    }

    // 2. Extract each meeting-record type, in parallel to save time.
    const extracted = await Promise.all(
      types.map((t) => askClaude(client, image, EXTRACT[t].prompt, EXTRACT[t].schema, usage)
        .then((data) => ({ type: t, data }))),
    );

    // CLF: loan rows take their VO names from the confirmed list (by serial number);
    // attendance pages add to the CLF's draft list until the MBK confirms it.
    for (const r of extracted) {
      // deno-lint-ignore no-explicit-any
      const d = r.data as any;
      if (r.type === "meeting_attendance_table") d.photo_view = ldpPhoto;
      if (r.type === "clf_loan_repayment") {
        d.vo_list_used = !!confirmedList;
        for (const row of confirmedList ? d.rows ?? [] : []) {
          const vo = confirmedList!.find((v) => v.serial === row.serial);
          if (vo) { row.vo_name_hi = vo.name_hi; if (vo.name) row.vo_name = vo.name; }
        }
      }
      if (r.type === "clf_attendance" && clf && !clf.vo_list_confirmed) {
        // deno-lint-ignore no-explicit-any
        const items = (d.vos ?? []).filter((v: any) => v.serial > 0 && v.vo_name_hi)
          // deno-lint-ignore no-explicit-any
          .map((v: any) => ({ serial: v.serial, name_hi: v.vo_name_hi, name: v.vo_name, village_hi: v.village_hi }));
        if (items.length) {
          const { error } = await admin.rpc("merge_vo_list", { p_clf: clf.id, p_items: items });
          if (error) console.error("merge_vo_list", error);
        }
      }
    }

    if (extracted.length) {
      const { error } = await admin.from("records").insert(extracted.map((r) => ({
        photo_id: photo.id,
        submission_id: photo.submission_id,
        type: r.type,
        original: r.data,
        data: r.data,
        flags: flagsFor(r.type, r.data),
      })));
      if (error) throw new Error("Could not save results: " + error.message);
    }
    await admin.from("photos").update({
      status: "done", error: null, pages, model: MODEL,
      input_tokens: usage.input, output_tokens: usage.output,
      processed_at: new Date().toISOString(),
    }).eq("id", photo.id);
  } catch (err) {
    console.error(err);
    await admin.from("photos").update({
      status: "error", error: friendlyError(err), model: MODEL,
      input_tokens: usage.input, output_tokens: usage.output,
      processed_at: new Date().toISOString(),
    }).eq("id", photo.id);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    // Team accounts may read any photo. Phones (anonymous sign-in, no password)
    // may read only photos of meetings they created, up to DAILY_LIMIT a day.
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "Not logged in" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();

    const { photoId } = await req.json();
    if (!photoId) return json({ error: "photoId is required" }, 400);

    const { data: photo } = await admin.from("photos")
      .select("*, submissions!inner(created_by, level, clf_id)").eq("id", photoId).single();
    if (!photo) return json({ error: "Photo not found" }, 404);
    const meeting = photo.submissions ?? {};
    const owner = meeting.created_by;
    delete photo.submissions;   // keep `photo` a plain photos row
    if (!profile) {
      if (owner !== user.id) return json({ error: "Not authorized" }, 403);
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const { count } = await admin.from("photos")
        .select("id, submissions!inner(created_by)", { count: "exact", head: true })
        .eq("submissions.created_by", user.id).gte("started_at", since).neq("id", photoId);
      if ((count ?? 0) >= DAILY_LIMIT) {
        await admin.from("photos").update({
          status: "error", error: `Daily photo limit reached (${DAILY_LIMIT} a day) — contact the team`,
          processed_at: new Date().toISOString(),
        }).eq("id", photoId);
        return json({ error: "Daily photo limit reached" }, 429);
      }
    }

    const startedAt = photo.started_at ? Date.parse(photo.started_at) : 0;
    if (photo.status === "processing" && Date.now() - startedAt < STALE_MS) {
      return json({ status: "processing" }, 202);  // already being read
    }

    // (Re)start: clear any earlier results for this photo.
    await admin.from("records").delete().eq("photo_id", photo.id);
    await admin.from("photos").update({
      status: "processing", error: null, started_at: new Date().toISOString(), processed_at: null,
    }).eq("id", photo.id);

    EdgeRuntime.waitUntil(processPhoto(admin, photo, meeting));
    return json({ status: "processing" }, 202);
  } catch (err) {
    console.error(err);
    return json({ error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
