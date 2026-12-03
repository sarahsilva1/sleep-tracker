-- Update 003: fix "function gen_salt(unknown) does not exist" when creating
-- or joining with a sync code.
--
-- SAFE TO RUN ON A DATABASE WITH REAL DATA, and safe to run more than once.
-- It changes no data: it only tells four existing functions where to find
-- the code-hashing functions.
--
-- Why: sync codes are hashed with pgcrypto (gen_salt / crypt). Supabase keeps
-- pgcrypto in its "extensions" schema, but these functions were told to look
-- only in "public", so they could not find it.
--
-- How to run: Supabase dashboard -> SQL Editor -> paste this whole file -> Run.

create extension if not exists pgcrypto with schema extensions;

alter function generate_setup_code_for_family(uuid, int) set search_path = public, extensions;
alter function create_family() set search_path = public, extensions;
alter function create_setup_code() set search_path = public, extensions;
alter function redeem_setup_code(text) set search_path = public, extensions;
