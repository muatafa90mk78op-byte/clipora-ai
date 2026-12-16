-- Hosted Postgres providers (e.g. Supabase) expose the public schema through an HTTP API.
-- Enable row level security with no policies so that API roles can read or write nothing;
-- the application connects as the table owner, which bypasses RLS.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;
