// SHG Register App — Supabase connection settings.
// The publishable key is meant to be public: security comes from the
// Row Level Security rules in supabase/schema.sql, not from hiding this key.
const SUPABASE_URL = 'https://vytqfopsgczcndznyddy.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_QOVgExLHkzi_JnwUeu2igA_378KsY8a';

// The shared login used by all CMs. They only type the password.
// (Create this user in Supabase → Authentication → Users.)
const CM_LOGIN_EMAIL = 'cm@shg-register.app';

const PHOTO_BUCKET = 'register-photos';

// Phones stay logged in (localStorage) so CMs don't retype the password.
// Named `sb`, not `supabase`: the CDN bundle already declares `supabase`.
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storage: window.localStorage },
});
