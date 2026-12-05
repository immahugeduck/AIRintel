-- Manual review metadata. No writes to the aircraft, encounter, or scoring tables.
create table if not exists airintel_private.review_items (
  user_id uuid not null,
  kind text not null,
  target_key text not null,
  status text not null default 'pending' check (status in ('pending', 'reviewed')),
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  note text not null default '' check (char_length(note) <= 2000),
  saved_at timestamptz not null default now(),
  primary key (user_id, kind, target_key),
  check ((kind = 'aircraft' and target_key ~ '^[0-9a-f]{6}$')
      or (kind = 'encounter' and target_key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))
);

alter table airintel_private.review_items enable row level security;
revoke all on airintel_private.review_items from public;

create index if not exists review_items_user_saved_idx
  on airintel_private.review_items (user_id, saved_at desc, kind, target_key);
