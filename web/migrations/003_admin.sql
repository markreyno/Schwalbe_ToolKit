create table employees (
  id bigint generated always as identity primary key,
  email text not null,
  display_name text not null,
  role text not null,
  password_hash text,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employees_email_unique unique (email),
  constraint employees_email_lower check (email = lower(email)),
  constraint employees_email_format check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  constraint employees_role_check check (role in ('admin', 'employee')),
  constraint employees_display_name_len check (char_length(display_name) between 1 and 80)
);

create table employee_permissions (
  employee_id bigint not null references employees (id) on delete cascade,
  permission text not null,
  primary key (employee_id, permission),
  constraint employee_permissions_known check (permission in (
    'services.control',
    'services.logs',
    'database.configure',
    'database.backup',
    'database.restore',
    'database.monitor',
    'remote.control',
    'employees.manage',
    'sessions.manage',
    'audit.read'
  ))
);

create table admin_sessions (
  id bigint generated always as identity primary key,
  employee_id bigint references employees (id) on delete cascade,
  email text not null,
  token_hash text not null,
  source text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  user_agent text not null default '',
  client_ip text not null default '',
  constraint admin_sessions_token_unique unique (token_hash),
  constraint admin_sessions_source_check check (source in ('access', 'password'))
);

create index admin_sessions_active_idx on admin_sessions (last_seen_at desc) where revoked_at is null;

create table audit_events (
  id bigint generated always as identity primary key,
  actor_email text not null,
  action text not null,
  target text not null default '',
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_events_created_at_idx on audit_events (created_at desc);

create table service_commands (
  id bigint generated always as identity primary key,
  service text not null,
  action text not null,
  requested_by text not null,
  status text not null default 'pending',
  detail text not null default '',
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint service_commands_service_check check (service in ('postgres', 'fastapi', 'tunnel')),
  constraint service_commands_action_check check (action in ('start', 'stop', 'restart')),
  constraint service_commands_status_check check (status in ('pending', 'running', 'succeeded', 'failed'))
);

create index service_commands_pending_idx on service_commands (created_at) where status = 'pending';

create table service_status (
  service text primary key,
  status text not null,
  detail text not null default '',
  updated_at timestamptz not null default now(),
  constraint service_status_service_check check (service in ('postgres', 'fastapi', 'tunnel'))
);

create table backup_schedule (
  id integer primary key,
  enabled boolean not null default false,
  hour smallint not null,
  minute smallint not null,
  retention_count integer not null default 14,
  last_run_on date,
  updated_at timestamptz not null default now(),
  constraint backup_schedule_singleton check (id = 1),
  constraint backup_schedule_hour check (hour between 0 and 23),
  constraint backup_schedule_minute check (minute between 0 and 59),
  constraint backup_schedule_retention check (retention_count between 1 and 90)
);

insert into backup_schedule (id, enabled, hour, minute, retention_count) values (1, false, 2, 0, 14);
