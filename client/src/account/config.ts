/**
 * Supabase (accounts + cloud saves). Set these when you build the game (on Render: Environment):
 *   VITE_SUPABASE_URL        e.g. https://abcd1234.supabase.co
 *   VITE_SUPABASE_ANON_KEY   the project's public "anon" key (safe to ship – the tables are locked by row-level security)
 * Without them the game works exactly as before, with no login.
 */
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
export const SUPABASE_URL = env.VITE_SUPABASE_URL?.trim() || '';
export const SUPABASE_ANON_KEY = env.VITE_SUPABASE_ANON_KEY?.trim() || '';
export const accountsEnabled = !!SUPABASE_URL && !!SUPABASE_ANON_KEY;
