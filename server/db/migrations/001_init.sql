-- Firas Digital IG Growth Manager: initial schema
create extension if not exists pgcrypto;

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  role text not null check (role in ('owner','approver','editor','viewer')),
  clinical_reviewer boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table sessions (
  id text primary key,               -- sha256 of the opaque session token
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

-- Tokens used by Claude Code agent sessions. Agents can create and edit content but can never approve or publish.
create table api_tokens (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  token_hash text not null unique,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table ig_accounts (
  id uuid primary key default gen_random_uuid(),
  ig_user_id text not null unique,
  username text not null,
  page_id text,
  is_default boolean not null default false,
  last_verified_at timestamptz,
  last_profile jsonb,
  created_at timestamptz not null default now()
);

create table media_assets (
  id uuid primary key default gen_random_uuid(),
  sha256 text not null,
  mime text not null,
  bytes bigint not null,
  width int,
  height int,
  duration_seconds numeric,
  storage_key text not null,        -- file name inside MEDIA_DIR
  source text not null check (source in ('render','upload','import','higgsfield','canva','adobe')),
  generation_prompt text,
  meta jsonb not null default '{}'::jsonb,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index media_assets_sha on media_assets(sha256);

create table strategies (
  id uuid primary key default gen_random_uuid(),
  period_type text not null check (period_type in ('month','week')),
  period_start date not null,
  title text not null,
  body jsonb not null,
  run_id uuid,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table content_items (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null,
  pillar text not null,
  audience text not null default '',
  format text not null check (format in ('IMAGE','CAROUSEL','REEL','STORY')),
  concept text not null default '',
  hook text not null default '',
  caption text not null default '',
  cta text not null default '',
  hashtags text[] not null default '{}',
  storyboard jsonb,                  -- reels: scenes, voiceover, on-screen text, music direction
  slides jsonb,                      -- carousels: slide copy used for rendering
  creative_direction text not null default '',
  suggested_publish_at timestamptz,
  timezone text not null default 'America/Toronto',
  ig_account_id uuid references ig_accounts(id),
  approval_status text not null default 'PENDING_APPROVAL'
    check (approval_status in ('DRAFT','PENDING_APPROVAL','CHANGES_REQUESTED','APPROVED','REJECTED')),
  publish_status text not null default 'NOT_SCHEDULED'
    check (publish_status in ('NOT_SCHEDULED','SCHEDULED','PUBLISHING','PUBLISHED','FAILED')),
  revision int not null default 1,
  content_hash text not null,
  safety_flags jsonb not null default '[]'::jsonb,
  requires_clinical_review boolean not null default false,
  clinical_review jsonb,             -- {by, at, content_hash, note}
  strategy_id uuid references strategies(id),
  notes text not null default '',
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_media_id text,
  permalink text,
  published_at timestamptz
);
create index content_items_status on content_items(approval_status, publish_status);
create index content_items_date on content_items(suggested_publish_at);

create table content_media (
  content_id uuid not null references content_items(id) on delete cascade,
  position int not null,
  media_asset_id uuid not null references media_assets(id),
  role text not null check (role in ('image','slide','video','cover')),
  primary key (content_id, position)
);

-- Immutable snapshot of every revision: what exactly was shown to the approver.
create table content_revisions (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references content_items(id) on delete cascade,
  revision int not null,
  content_hash text not null,
  snapshot jsonb not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (content_id, revision)
);

create table approvals (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references content_items(id) on delete cascade,
  revision int not null,
  content_hash text not null,
  ig_user_id text,
  action text not null check (action in ('APPROVE_PUBLISH','APPROVE_SCHEDULE','REQUEST_CHANGES','REJECT','SAVE_DRAFT')),
  scheduled_for timestamptz,
  comment text not null default '',
  acknowledged_flags jsonb not null default '[]'::jsonb,
  decided_by uuid not null references users(id),
  decided_at timestamptz not null default now(),
  invalidated_at timestamptz,
  invalidated_reason text,
  consumed_at timestamptz
);
create index approvals_content on approvals(content_id, decided_at desc);

create table publish_attempts (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references content_items(id) on delete cascade,
  approval_id uuid not null references approvals(id),
  content_hash text not null,
  ig_user_id text not null,
  status text not null check (status in ('STARTED','SUCCEEDED','FAILED','UNKNOWN')),
  stage text not null default 'validate',
  container_ids jsonb not null default '[]'::jsonb,
  ig_media_id text,
  permalink text,
  meta_response jsonb,
  error jsonb,
  triggered_by text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
-- A content item can be successfully published at most once.
create unique index publish_once on publish_attempts(content_id) where status = 'SUCCEEDED';
-- Only one in-flight attempt per content item.
create unique index publish_inflight on publish_attempts(content_id) where status = 'STARTED';

create table audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('user','agent','system')),
  actor_id text not null,
  actor_label text not null default '',
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb
);
create index audit_entity on audit_log(entity_type, entity_id);

create function audit_log_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_immutable();

create table analytics_snapshots (
  id uuid primary key default gen_random_uuid(),
  ig_user_id text not null,
  scope text not null check (scope in ('account','media')),
  ig_media_id text,
  captured_at timestamptz not null default now(),
  metrics jsonb not null,            -- only metrics Meta actually returned
  unavailable jsonb not null default '[]'::jsonb,  -- metrics requested but not returned, with reason
  media_meta jsonb
);
create index analytics_scope on analytics_snapshots(scope, captured_at desc);
create index analytics_media on analytics_snapshots(ig_media_id, captured_at desc);

create table agent_runs (
  id uuid primary key default gen_random_uuid(),
  agent text not null,
  task text not null,
  trigger text not null check (trigger in ('manual','scheduled','claude_code')),
  status text not null check (status in ('RUNNING','SUCCEEDED','FAILED')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  error text,
  started_by text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index agent_runs_recent on agent_runs(started_at desc);

create table agent_logs (
  id bigserial primary key,
  run_id uuid not null references agent_runs(id) on delete cascade,
  at timestamptz not null default now(),
  level text not null check (level in ('info','warn','error')),
  message text not null,
  data jsonb
);

create table competitors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  instagram_handle text,
  website text,
  market text,
  positioning text not null default '',
  notes text not null default '',
  sources text[] not null default '{}',
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (name)
);

create table research_notes (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('trend','observation','opportunity','pain_point','competitor_content')),
  competitor_id uuid references competitors(id) on delete set null,
  title text not null,
  body text not null,
  sources text[] not null default '{}',
  run_id uuid references agent_runs(id) on delete set null,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table reports (
  id uuid primary key default gen_random_uuid(),
  period_type text not null check (period_type in ('week','month')),
  period_start date not null,
  period_end date not null,
  body jsonb not null,
  run_id uuid,
  created_at timestamptz not null default now()
);

create table settings (
  key text primary key,
  value jsonb not null,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

create sequence content_code_seq;
