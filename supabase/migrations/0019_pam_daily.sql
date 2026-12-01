-- 0018: Pam's daily update (D129). Safe to run twice.
--
-- What changes, in plain words:
--   companies   get the email domains that identify their people (bdo.com.au, bdo.global)
--   contacts    get "want to meet", and a source (who added them, from which meeting)
--   meetings    keep who attended
--   pam_*       Pam's settings, her run log, the meetings she has already read (an unreadable
--               fingerprint only), and her saved research
-- Row level security on with no policies, as every other table: only the server reaches them.

alter table crm_companies add column if not exists email_domains text;
alter table crm_contacts add column if not exists want_to_meet text;
alter table crm_contacts add column if not exists source text;
alter table crm_contacts add column if not exists source_meeting_id uuid references crm_meetings (id) on delete set null;
alter table crm_meetings add column if not exists attendees jsonb;
create index if not exists crm_meetings_fireflies_idx on crm_meetings (fireflies_id);

create table if not exists pam_settings (
  id int primary key default 1 check (id = 1),
  mode text not null default 'off',
  audience text not null default 'marrs',
  live_since timestamptz,
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into pam_settings (id) values (1) on conflict (id) do nothing;

create table if not exists pam_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  dry boolean not null default true,
  trigger text not null default 'schedule',
  window_from timestamptz,
  window_to timestamptz,
  meetings_read int not null default 0,
  meetings_matched int not null default 0,
  meetings_not_in_crm int not null default 0,
  changes jsonb,
  email_to text[],
  email_status text,
  digest_html text,
  error text
);
create index if not exists pam_runs_started_idx on pam_runs (started_at desc);

create table if not exists pam_seen (
  fingerprint text primary key,
  matched boolean not null,
  run_id uuid,
  seen_at timestamptz not null default now()
);

create table if not exists pam_insights (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references crm_companies (id) on delete cascade,
  subject text,
  fact text not null,
  source_url text,
  source_title text,
  run_id uuid,
  found_at timestamptz not null default now()
);
create index if not exists pam_insights_company_idx on pam_insights (company_id, found_at desc);

alter table pam_settings enable row level security;
alter table pam_runs     enable row level security;
alter table pam_seen     enable row level security;
alter table pam_insights enable row level security;
