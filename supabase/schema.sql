-- Snag game storage for Supabase.
-- Paste this into Supabase → SQL Editor → New query, and press Run.
--
-- One row per field of a game room (the same shape as a Redis hash).
-- Row Level Security is on with no policies, so the public "anon" key can
-- read or write nothing; only Snag's server (service_role key) can.

create table if not exists public.snag_room_fields (
  room       text        not null,
  field      text        not null,
  value      text        not null,
  expires_at timestamptz not null default now() + interval '6 hours',
  primary key (room, field)
);

create index if not exists snag_room_fields_expires_at on public.snag_room_fields (expires_at);

alter table public.snag_room_fields enable row level security;

-- Newer Supabase projects don't grant table access automatically.
-- Only the server key (service_role) may use this table; the public keys may not.
grant select, insert, update, delete on public.snag_room_fields to service_role;
revoke all on public.snag_room_fields from anon, authenticated;
