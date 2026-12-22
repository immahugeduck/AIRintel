-- When the always-on net was actually listening, per watch-area owner.
--
-- One row is an unbroken stretch of successful checks of one circle. Each successful sweep extends the newest row, or
-- starts a new one after a break or when the circle moves, so a day of steady sweeping is one row, not ~2,700.
-- A check that finds no aircraft still counts: that is what separates "nothing flew over" from "nobody was listening".
-- Written only by the sweep (server/net-coverage.ts). Starts empty and is never backfilled: earlier time is Unknown.
create table if not exists airintel_private.net_coverage (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  radius_mi double precision not null check (radius_mi >= 1 and radius_mi <= 50),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  sweeps integer not null default 1 check (sweeps > 0),
  check (ended_at >= started_at)
);

alter table airintel_private.net_coverage enable row level security;
revoke all on airintel_private.net_coverage from public;

create index if not exists net_coverage_user_ended_idx
  on airintel_private.net_coverage (user_id, ended_at desc);
