-- No access to legacy finance tables or shared read caches.
create schema jaeger_members;
revoke all on schema jaeger_members from public, anon, authenticated;
create table jaeger_members.invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text unique not null,
  expires_at timestamptz not null default now()+interval '7 days'
);
create table jaeger_members.spaces (
  id uuid primary key default gen_random_uuid(),
  key_hash text not null unique,
  revision bigint not null default 1,
  data jsonb not null check(jsonb_typeof(data)='object'),
  updated_at timestamptz not null default now()
);
create table jaeger_members.sessions (
  token_hash text primary key,
  member_id uuid not null references jaeger_members.spaces(id) on delete cascade,
  expires_at timestamptz not null default now()+interval '30 days'
);
create index member_session_idx on jaeger_members.sessions(member_id);
create index member_session_expiry on jaeger_members.sessions(expires_at);
alter table jaeger_members.invites enable row level security;
alter table jaeger_members.spaces enable row level security;
alter table jaeger_members.sessions enable row level security;
revoke all on all tables in schema jaeger_members from public, anon, authenticated;
grant usage on schema jaeger_members to service_role;
grant select, insert, delete on jaeger_members.invites, jaeger_members.sessions to service_role;
grant select, insert, update on jaeger_members.spaces to service_role;

create function public.jaeger_member_request(op text, payload jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  member jaeger_members.spaces;
  invite jaeger_members.invites;
  session_hash text := payload->>'session';
  key_digest text := payload->>'key';
begin
  if op='invite' then
    delete from jaeger_members.invites where expires_at<=now();
    insert into jaeger_members.invites(token_hash) values(payload->>'token') returning * into invite;
    return jsonb_build_object('id',invite.id,'expires',invite.expires_at);
  elsif op='list' then
    return jsonb_build_object('invites',coalesce((select jsonb_agg(jsonb_build_object('id',id,'expires',expires_at) order by expires_at desc)
      from jaeger_members.invites where expires_at>now()),'[]'::jsonb));
  elsif op='revoke' then
    delete from jaeger_members.invites where id=(payload->>'id')::uuid;
    return jsonb_build_object('revoked',found);
  elsif op='check' then
    return jsonb_build_object('valid',exists(select 1 from jaeger_members.invites where token_hash=payload->>'token' and expires_at>now()));
  elsif op='logout' then
    delete from jaeger_members.sessions where token_hash=session_hash;
    return '{}'::jsonb;
  end if;
  if session_hash is null or length(session_hash)<>64 then return null; end if;
  if op in ('join','login') then
    if op='join' then
      delete from jaeger_members.invites where token_hash=payload->>'token' and expires_at>now();
      if not found then return null; end if;
      insert into jaeger_members.spaces(key_hash,data) values(key_digest,payload->'data') returning * into member;
    else
      select * into member from jaeger_members.spaces where key_hash=key_digest;
      if not found then return null; end if;
    end if;
    delete from jaeger_members.sessions where expires_at<=now();
    insert into jaeger_members.sessions(token_hash,member_id) values(session_hash,member.id);
  elsif op in ('read','save') then
    select m.* into member from jaeger_members.sessions s join jaeger_members.spaces m on m.id=s.member_id
      where s.token_hash=session_hash and s.expires_at>now();
    if not found then return null; end if;
    if op='save' then
      update jaeger_members.spaces set data=payload->'data',revision=revision+1,updated_at=now()
        where id=member.id and revision=(payload->>'revision')::bigint returning * into member;
      if not found then return '{"conflict":true}'::jsonb; end if;
    end if;
  else
    return null;
  end if;
  return jsonb_build_object('revision',member.revision,'data',member.data,'space',member.id);
end;
$$;
revoke all on function public.jaeger_member_request(text,jsonb) from public,anon,authenticated;
grant execute on function public.jaeger_member_request(text,jsonb) to service_role;
