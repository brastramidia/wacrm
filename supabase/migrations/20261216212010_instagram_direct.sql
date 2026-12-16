-- One active professional account per workspace. The browser never reads these tables.
create table public.instagram_connections (
  id uuid unique not null default gen_random_uuid(),
  account_id uuid primary key references public.accounts on delete cascade,
  professional_id text unique not null check (professional_id ~ '^[0-9]+$'),
  username text not null,
  encrypted_token text not null,
  expires_at timestamptz not null,
  revision uuid not null default gen_random_uuid(),
  last_error text,
  connected_at timestamptz not null default now()
);
create table public.instagram_oauth (
  state_hash text primary key,
  user_id uuid not null references auth.users on delete cascade,
  account_id uuid not null references public.accounts on delete cascade,
  expires_at timestamptz not null
);
alter table public.instagram_connections enable row level security;
alter table public.instagram_oauth enable row level security;
revoke all on public.instagram_connections, public.instagram_oauth from public, anon, authenticated;
grant select, insert, update, delete on public.instagram_connections, public.instagram_oauth to service_role;

alter table public.contacts
  add column instagram_account_id text,
  add column instagram_id text,
  add column instagram_username text,
  add column channel text generated always as
    (case when instagram_id is null then 'whatsapp' else 'instagram' end) stored,
  add constraint instagram_identity check (
    (instagram_id is null and instagram_account_id is null and instagram_username is null)
    or (instagram_id is not null and instagram_account_id is not null
      and instagram_id ~ '^[0-9]+$' and instagram_account_id ~ '^[0-9]+$'
      and phone = '' and wa_user_id is null)
  ),
  add unique(account_id, instagram_account_id, instagram_id);

-- A browser can edit a customer's details, never their delivery address or window.
create function public.guard_direct_identity() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'contacts' then
    if tg_op = 'INSERT' then
      if new.instagram_id is not null and current_user not in ('service_role','postgres') then
        raise exception 'Reserved identity';
      end if;
    elsif (new.instagram_id,new.instagram_account_id) is distinct from (old.instagram_id,old.instagram_account_id)
       or (old.instagram_id is not null and new.account_id <> old.account_id) then
      raise exception 'Immutable channel identity';
    end if;
  elsif not exists(select 1 from contacts where id=new.contact_id and account_id=new.account_id) then
    raise exception 'Invalid contact for account';
  elsif tg_op = 'UPDATE' and (new.contact_id,new.account_id) is distinct from (old.contact_id,old.account_id)
    and exists (select 1 from contacts where id in (new.contact_id,old.contact_id) and instagram_id is not null) then
    raise exception 'Immutable Direct conversation';
  end if;
  return new;
end $$;
create trigger guard_contact_channel before insert or update on public.contacts
  for each row execute function public.guard_direct_identity();
create trigger guard_conversation_channel before insert or update of account_id, contact_id on public.conversations
  for each row execute function public.guard_direct_identity();

alter table public.deals add column origin_channel text
  check (origin_channel in ('whatsapp','instagram'));
update public.deals d set origin_channel = c.channel from public.contacts c
  where c.id=d.contact_id and c.account_id=d.account_id;
create function public.set_deal_origin() returns trigger language plpgsql set search_path = public as $$
begin
  if new.contact_id is not null and not exists(
      select 1 from contacts where id=new.contact_id and account_id=new.account_id
  ) then
    raise exception 'Invalid deal contact';
  end if;
  if tg_op='UPDATE' and old.origin_channel is not null then
    new.origin_channel := old.origin_channel;
  else
    select channel into new.origin_channel from contacts where id=new.contact_id and account_id=new.account_id;
  end if;
  return new;
end $$;
create trigger set_deal_origin before insert or update of contact_id, account_id, origin_channel on public.deals
  for each row execute function public.set_deal_origin();

alter table public.ai_configs add column channels text[] not null default '{whatsapp}'
  check (channels <@ array['whatsapp','instagram']);

-- Keep contact creation, conversation, deduplication, unread counter and preview atomic.
create function public.record_direct_message(
  professional text, peer text, mid text, body text, sent_at timestamptz,
  direction text default 'customer', agent uuid default null, generated boolean default false,
  workspace uuid default null
) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  tenant uuid;
  owner_id uuid;
  person uuid;
  thread uuid;
  msg uuid;
  created boolean;
  needs_profile boolean;
  first_message boolean;
  latest boolean;
begin
  select a.id, a.owner_user_id into tenant, owner_id
    from instagram_connections i join accounts a on a.id=i.account_id
    where i.professional_id=professional and (workspace is null or workspace=a.id)
      and sent_at >= i.connected_at for share of i;
  if tenant is null then return null; end if;
  if direction <> 'customer' and not exists (
    select 1 from contacts where account_id=tenant and instagram_account_id=professional and instagram_id=peer
  ) then return null; end if;
  insert into contacts(account_id,user_id,phone,name,instagram_account_id,instagram_id)
    values(tenant,owner_id,'','Instagram · ' || right(peer,6),professional,peer)
    on conflict(account_id,instagram_account_id,instagram_id) do nothing returning id into person;
  created := found;
  select id, instagram_username is null into person, needs_profile from contacts where account_id=tenant and instagram_account_id=professional
    and instagram_id=peer for update;
  insert into conversations(account_id,user_id,contact_id)
    values(tenant,owner_id,person) on conflict(account_id,contact_id) do nothing;
  select id, last_message_at is null or last_message_at <= sent_at into thread,latest
    from conversations where account_id=tenant and contact_id=person for update;
  first_message := not exists(select 1 from messages where conversation_id=thread and sender_type='customer');
  insert into messages(conversation_id,message_id,sender_type,sender_id,content_text,created_at,ai_generated)
    values(thread,mid,direction,agent,body,sent_at,generated)
    on conflict(conversation_id,message_id) do nothing returning id into msg;
  if msg is null then
    if direction = 'customer' then return null; end if;
    select id into msg from messages where conversation_id=thread and message_id=mid;
    return jsonb_build_object('id',msg);
  end if;
  update conversations set
    last_message_text=case when latest then body else last_message_text end,
    last_message_at=greatest(last_message_at,sent_at),
    unread_count=coalesce(unread_count,0)+case when direction='customer' then 1 else 0 end,
    status=case when latest and direction='customer' and status='closed' then 'open' else status end
    where id=thread;
  return jsonb_build_object('accountId',tenant,'userId',owner_id,'contactId',person,
    'conversationId',thread,'id',msg,'created',created,'needsProfile',needs_profile,'first',first_message,'latest',latest);
end $$;
revoke execute on function public.record_direct_message from public, anon, authenticated;
grant execute on function public.record_direct_message to service_role;
