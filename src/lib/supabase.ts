import { createClient } from "@supabase/supabase-js";

// Server-only: uses the secret key, so never import this into a client component
export const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { auth: { persistSession: false } },
);