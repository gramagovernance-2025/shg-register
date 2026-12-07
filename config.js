// SHG Register App — Supabase connection settings.
// The publishable key is meant to be public: security comes from the
// Row Level Security rules in supabase/schema.sql, not from hiding this key.
const SUPABASE_URL = 'https://vytqfopsgczcndznyddy.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_QOVgExLHkzi_JnwUeu2igA_378KsY8a';

const PHOTO_BUCKET = 'register-photos';

// Sessions are kept in localStorage: each phone keeps its anonymous identity
// (and so its own meetings) until the browser data is cleared.
// Named `sb`, not `supabase`: the CDN bundle already declares `supabase`.
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storage: window.localStorage },
});
