-- Reuse the order chat for web receipts without creating fake Telegram users.
create table umma_private.delivery_chat_guests (
  order_id uuid primary key references public.cafe_orders(id),
  actor bigint generated always as identity (increment -1 start -1 maxvalue -1) unique
);
alter table umma_private.delivery_chat_guests enable row level security;
revoke all on umma_private.delivery_chat_guests from public, anon, authenticated;

alter table umma_private.delivery_chat_profiles
  drop constraint delivery_chat_profiles_actor_fkey,
  add column telegram_actor bigint generated always as (case when actor > 0 then actor end) stored references public.telegram_users(telegram_id),
  add column guest_actor bigint generated always as (case when actor < 0 then actor end) stored references umma_private.delivery_chat_guests(actor),
  add check (actor <> 0);
alter table umma_private.delivery_chat_messages
  drop constraint delivery_chat_messages_sender_fkey,
  drop constraint delivery_chat_messages_recipient_fkey,
  add column telegram_sender bigint generated always as (case when sender > 0 then sender end) stored references public.telegram_users(telegram_id),
  add column telegram_recipient bigint generated always as (case when recipient > 0 then recipient end) stored references public.telegram_users(telegram_id),
  add column guest_sender bigint generated always as (case when sender < 0 then sender end) stored references umma_private.delivery_chat_guests(actor),
  add column guest_recipient bigint generated always as (case when recipient < 0 then recipient end) stored references umma_private.delivery_chat_guests(actor),
  add check (sender <> 0 and recipient <> 0);

create function umma_private.delivery_guest_actor(p_order uuid)
returns bigint language plpgsql set search_path = '' as $$
declare guest bigint;
begin
  select actor into guest from umma_private.delivery_chat_guests where order_id=p_order;
  if guest is null then
    insert into umma_private.delivery_chat_guests(order_id) values (p_order)
      on conflict(order_id) do nothing returning actor into guest;
    if guest is null then
      select actor into guest from umma_private.delivery_chat_guests where order_id=p_order;
    end if;
  end if;
  return guest;
end;
$$;

create function public.cafe_delivery_guest_identity(p_order uuid, p_request_key uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  perform from public.cafe_orders o
   where o.id=p_order and o.order_type='delivery' and o.customer_telegram_id is null
     and o.created_at >= now()-interval '30 days' and public.umma_verify_guest_delivery_request(p_order,p_request_key)
   for share;
  if not found then return null; end if;
  return umma_private.delivery_guest_actor(p_order);
end;
$$;

create function umma_private.delivery_contact_open(o public.cafe_orders)
returns boolean language sql stable set search_path = '' as $$
  select (o).order_type='delivery' and (o).green_sm_stage is null
    and (o).status not in ('completed','cancelled')
    and (o).delivery_status in ('courier_assigned','picked_up')
    and (o).created_at >= now()-interval '30 days'
$$;

create function public.cafe_delivery_contact(p_order uuid, p_actor bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.cafe_orders%rowtype; web_customer boolean;
begin
  select * into o from public.cafe_orders where id=p_order for share;
  if not found or not coalesce(umma_private.delivery_contact_open(o),false)
      or o.courier_telegram_id is distinct from p_actor or p_actor is null
      or not exists (select from public.telegram_users where telegram_id=p_actor and is_active)
  then raise exception 'CHAT_ACCESS'; end if;
  web_customer := o.customer_telegram_id is null and exists (
    select from umma_private.public_guest_requests where order_id=o.id
  );
  return jsonb_build_object('phone',o.customer_phone,'chat',web_customer or exists (
    select from public.telegram_users where telegram_id=o.customer_telegram_id and telegram_id<>p_actor and is_active
  ));
end;
$$;

create or replace function umma_private.chat_context(p_order uuid,p_actor bigint,p_write boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.cafe_orders%rowtype; customer bigint; peer bigint; is_customer boolean; active boolean;
begin
  select * into o from public.cafe_orders where id=p_order for share;
  if not found or o.order_type<>'delivery' or o.created_at < now()-interval '30 days'
    or p_actor is null or (p_actor>0 and not exists (
      select from public.telegram_users where telegram_id=p_actor and is_active
    )) then raise exception 'CHAT_ACCESS'; end if;
  customer := o.customer_telegram_id;
  if customer is null and exists(select from umma_private.public_guest_requests where order_id=o.id) then
    customer := umma_private.delivery_guest_actor(o.id);
  end if;
  if p_actor is distinct from customer and p_actor is distinct from o.courier_telegram_id
    then raise exception 'CHAT_ACCESS'; end if;
  is_customer := p_actor=customer;
  active := coalesce(umma_private.delivery_contact_open(o),false);
  if p_actor=o.courier_telegram_id and not active then raise exception 'CHAT_ACCESS'; end if;
  peer := case when is_customer then o.courier_telegram_id else customer end;
  if peer=p_actor then raise exception 'CHAT_ACCESS'; end if;
  if peer>0 and not exists(select from public.telegram_users where telegram_id=peer and is_active) then peer:=null; end if;
  if p_write and (peer is null or not active) then raise exception 'CHAT_CLOSED'; end if;
  return jsonb_build_object('orderNumber',o.order_number,'peer',peer,
    'language',umma_private.delivery_chat_language(p_actor),
    'peerLanguage',umma_private.delivery_chat_language(peer),
    'role',case when is_customer then 'customer' else 'courier' end,'canSend',peer is not null and active);
end;
$$;

create function umma_private.delivery_chat_language(p_actor bigint)
returns text language sql stable set search_path = '' as $$
  select coalesce((select language from umma_private.delivery_chat_profiles where actor=p_actor),
    (select split_part(replace(language_code,'_','-'),'-',1) from public.telegram_users where telegram_id=p_actor
      and split_part(replace(language_code,'_','-'),'-',1) in ('ru','en','vi','ar','id','th','zh','ko','fr','de','pt','tr','tk','tg','uz','ja','ug')), 'en')
$$;

-- Same signaling protocol as UMMA calls, with a distinct order-scoped channel.
create table umma_private.cafe_delivery_calls (
  id uuid primary key,
  order_id uuid not null unique references public.cafe_orders(id) on delete cascade,
  caller bigint not null,
  callee bigint not null,
  caller_device uuid not null,
  callee_device uuid,
  offer text not null check (length(offer) between 1 and 48000),
  answer text check (length(answer) between 1 and 48000),
  caller_until timestamptz not null default now()+interval '80 seconds',
  callee_until timestamptz not null default now()+interval '80 seconds',
  expires_at timestamptz not null default now()+interval '80 seconds',
  check (caller<>callee)
);
alter table umma_private.cafe_delivery_calls enable row level security;
revoke all on umma_private.cafe_delivery_calls from public,anon,authenticated;
create index cafe_delivery_calls_callee on umma_private.cafe_delivery_calls(callee,expires_at);
select cron.schedule('cafe-delivery-calls-expiry','*/5 * * * *',
  $$delete from umma_private.cafe_delivery_calls where expires_at<=now()$$);

create function umma_private.delivery_call_state(
  c umma_private.cafe_delivery_calls, p_actor bigint, ctx jsonb
) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',(c).id,'orderId',(c).order_id,'mode','audio','incoming',p_actor=(c).callee,
    'name','#'||(ctx->>'orderNumber'), 'peerRole',case when ctx->>'role'='customer' then 'courier' else 'customer' end,
    'offer',case when p_actor=(c).callee and (c).callee_device is null then (c).offer end,
    'answer',case when p_actor=(c).caller then (c).answer end)
$$;

create function public.cafe_delivery_call(p_action text,p_device uuid,p_actor bigint,p_order uuid,p_call uuid,p_sdp text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c umma_private.cafe_delivery_calls%rowtype; ctx jsonb; peer bigint; is_caller boolean;
begin
  if p_action='poll' and p_call is null then
    for c in select * from umma_private.cafe_delivery_calls
      where callee=p_actor and callee_device is null and expires_at>now()
        and (p_order is null or order_id=p_order) order by expires_at
    loop
      begin ctx:=umma_private.chat_context(c.order_id,p_actor,true);
      exception when raise_exception then continue; end;
      if (ctx->>'peer')::bigint=c.caller then
        return jsonb_build_object('ok',true,'call',umma_private.delivery_call_state(c,p_actor,ctx));
      end if;
    end loop;
    return jsonb_build_object('ok',true,'call',null);
  end if;
  if p_action='start' then
    ctx:=umma_private.chat_context(p_order,p_actor,true);
    peer:=(ctx->>'peer')::bigint;
    if not public.cafe_web_rate_allow('delivery-call:'||p_actor::text) then raise exception 'Please wait'; end if;
    delete from umma_private.cafe_delivery_calls where order_id=p_order and
      (expires_at<=now() or not ((caller=p_actor and callee=peer) or (caller=peer and callee=p_actor)));
    insert into umma_private.cafe_delivery_calls(id,order_id,caller,callee,caller_device,offer)
      values(p_call,p_order,p_actor,peer,p_device,p_sdp)
      on conflict(order_id) do nothing returning * into c;
    if not found then return jsonb_build_object('ok',true,'busy',true); end if;
  else
    select * into c from umma_private.cafe_delivery_calls where id=p_call and expires_at>now()
      and p_actor in (caller,callee) and (p_order is null or order_id=p_order);
    if not found then return jsonb_build_object('ok',true,'call',null); end if;
    begin ctx:=umma_private.chat_context(c.order_id,p_actor,true);
    exception when raise_exception then return jsonb_build_object('ok',true,'call',null); end;
    if (ctx->>'peer')::bigint is distinct from (case when p_actor=c.caller then c.callee else c.caller end) then
      return jsonb_build_object('ok',true,'call',null);
    end if;
    select * into c from umma_private.cafe_delivery_calls where id=p_call and expires_at>now() for update;
    if not found then return jsonb_build_object('ok',true,'call',null); end if;
    is_caller:=p_actor=c.caller;
    if (is_caller and c.caller_device<>p_device)
      or (not is_caller and c.callee_device is not null and c.callee_device<>p_device)
      then return jsonb_build_object('ok',true,'call',null); end if;
    if p_action='answer' and not is_caller and c.callee_device is null then
      update umma_private.cafe_delivery_calls set callee_device=p_device,answer=p_sdp,
        caller_until=now()+interval '60 seconds',callee_until=now()+interval '60 seconds',expires_at=now()+interval '60 seconds'
        where id=p_call returning * into c;
    elsif p_action='end' then
      delete from umma_private.cafe_delivery_calls where id=p_call;
      return jsonb_build_object('ok',true,'call',null);
    elsif p_action='poll' then
      if c.callee_device is not null then
        update umma_private.cafe_delivery_calls set
          caller_until=case when is_caller then now()+interval '60 seconds' else caller_until end,
          callee_until=case when is_caller then callee_until else now()+interval '60 seconds' end,
          expires_at=least(case when is_caller then now()+interval '60 seconds' else caller_until end,
            case when is_caller then callee_until else now()+interval '60 seconds' end)
          where id=p_call;
      end if;
    else return jsonb_build_object('ok',true,'call',null);
    end if;
  end if;
  return jsonb_build_object('ok',true,'call',umma_private.delivery_call_state(c,p_actor,ctx));
end;
$$;

revoke all on function umma_private.delivery_guest_actor(uuid),umma_private.delivery_contact_open(public.cafe_orders),
  umma_private.delivery_chat_language(bigint),umma_private.delivery_call_state(umma_private.cafe_delivery_calls,bigint,jsonb),
  public.cafe_delivery_guest_identity(uuid,uuid),public.cafe_delivery_contact(uuid,bigint),
  public.cafe_delivery_call(text,uuid,bigint,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.cafe_delivery_guest_identity(uuid,uuid),public.cafe_delivery_contact(uuid,bigint),
  public.cafe_delivery_call(text,uuid,bigint,uuid,uuid,text) to service_role;
