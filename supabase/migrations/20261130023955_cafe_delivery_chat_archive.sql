-- The delivery event records handover even when cash collection completes the order later.
create function umma_private.delivery_chat_deadline(o public.cafe_orders)
returns timestamptz language sql stable set search_path = '' as $$
  select case when (o).delivery_status='delivered' or (o).status='completed' then
    coalesce(
      (select min(e.created_at) from public.cafe_order_events e
       where e.order_id=(o).id and e.to_status='delivered'),
      (o).customer_received_at,
      (select min(p.verified_at) from public.cafe_delivery_proofs p
       where p.order_id=(o).id and p.courier_telegram_id=(o).courier_telegram_id and p.kind='handover'),
      (o).completed_at
    ) + interval '12 hours'
  end;
$$;

create or replace function umma_private.chat_context(p_order uuid,p_actor bigint,p_write boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.cafe_orders%rowtype;
  customer bigint;
  peer bigint;
  is_customer boolean;
  closed_order boolean;
  deadline timestamptz;
  checked_at timestamptz;
  can_send boolean;
begin
  select * into o from public.cafe_orders where id=p_order for share;
  if not found or o.order_type<>'delivery' or o.green_sm_stage is not null
    or p_actor is null or (p_actor>0 and not exists (
      select from public.telegram_users where telegram_id=p_actor and is_active
    )) then raise exception 'CHAT_ACCESS'; end if;

  customer := o.customer_telegram_id;
  if customer is null and exists(select from umma_private.public_guest_requests where order_id=o.id) then
    customer := umma_private.delivery_guest_actor(o.id);
  end if;
  if p_actor is distinct from customer and p_actor is distinct from o.courier_telegram_id
    then raise exception 'CHAT_ACCESS'; end if;
  is_customer := p_actor is not distinct from customer;
  peer := case when is_customer then o.courier_telegram_id else customer end;
  if peer=p_actor then raise exception 'CHAT_ACCESS'; end if;

  closed_order := o.status in ('completed','cancelled') or coalesce(o.delivery_status='delivered',false);
  deadline := umma_private.delivery_chat_deadline(o);
  checked_at := clock_timestamp();
  can_send := coalesce(peer is not null and o.status<>'cancelled'
    and (case when closed_order then checked_at<deadline
         else o.delivery_status in ('courier_assigned','picked_up') end)
    and (peer<0 or exists(select from public.telegram_users where telegram_id=peer and is_active)),false);
  if p_write and not can_send then raise exception 'CHAT_CLOSED'; end if;

  return jsonb_build_object('orderNumber',o.order_number,'peer',peer,
    'language',umma_private.delivery_chat_language(p_actor),
    'peerLanguage',umma_private.delivery_chat_language(peer),
    'role',case when is_customer then 'customer' else 'courier' end,
    'canSend',can_send,'closesAt',deadline,'checkedAt',checked_at,
    'archived',closed_order and (o.status='cancelled' or deadline is null or checked_at>=deadline));
end;
$$;

-- The original private receipt continues to authorize the saved chat.
create or replace function public.cafe_delivery_guest_identity(p_order uuid,p_request_key uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  perform from public.cafe_orders o
   where o.id=p_order and o.order_type='delivery' and o.customer_telegram_id is null
     and public.umma_verify_guest_delivery_request(p_order,p_request_key)
   for share;
  if not found then return null; end if;
  return umma_private.delivery_guest_actor(p_order);
end;
$$;

create function umma_private.delivery_chat_summary(p_order uuid,p_actor bigint,p_peer bigint)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'unread',(select count(*) from umma_private.delivery_chat_messages
      where order_id=p_order and recipient=p_actor and sender=p_peer and read_at is null and sent_at is not null),
    'lastMessage',(select jsonb_build_object('kind',kind,'text',left(body,150),'at',sent_at)
      from umma_private.delivery_chat_messages
      where order_id=p_order and sent_at is not null and
        ((sender=p_actor and recipient=p_peer) or (sender=p_peer and recipient=p_actor))
      order by seq desc limit 1)
  );
$$;

create function public.cafe_delivery_chat_preview(p_order uuid,p_actor bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ctx jsonb;
begin
  ctx := umma_private.chat_context(p_order,p_actor);
  return (ctx - 'peer' - 'peerLanguage' - 'language') ||
    umma_private.delivery_chat_summary(p_order,p_actor,(ctx->>'peer')::bigint);
end;
$$;

create function public.cafe_courier_chat_inbox(p_actor bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(threads.item order by threads.created_at desc),'[]'::jsonb)
  from (
    select o.created_at, jsonb_build_object('id',o.id,'orderNumber',o.order_number,
      'closesAt',d.deadline,'checkedAt',statement_timestamp(),
      'archived',o.status='cancelled' or (
        (o.status='completed' or coalesce(o.delivery_status='delivered',false)) and
        (d.deadline is null or statement_timestamp()>=d.deadline))
    ) || umma_private.delivery_chat_summary(o.id,p_actor,coalesce(o.customer_telegram_id,g.actor)) as item
    from public.cafe_orders o
    left join umma_private.delivery_chat_guests g on g.order_id=o.id
    left join lateral (select umma_private.delivery_chat_deadline(o) as deadline) d on true
    where o.order_type='delivery' and o.green_sm_stage is null and o.courier_telegram_id=p_actor
      and o.customer_telegram_id is distinct from p_actor
      and exists(select from public.telegram_users u where u.telegram_id=p_actor and u.is_active)
      and (coalesce(o.customer_telegram_id,g.actor) is not null or exists (
        select from umma_private.public_guest_requests r where r.order_id=o.id
      ))
  ) threads;
$$;


-- Calls and external contact still close at handover.
create function umma_private.delivery_call_context(p_order uuid,p_actor bigint)
returns jsonb language plpgsql set search_path = '' as $$
declare o public.cafe_orders%rowtype;
begin
  select * into o from public.cafe_orders where id=p_order for share;
  if not found or not coalesce(umma_private.delivery_contact_open(o),false) then
    raise exception 'CHAT_CLOSED';
  end if;
  return umma_private.chat_context(p_order,p_actor,true);
end;
$$;

create or replace function public.cafe_delivery_call(p_action text,p_device uuid,p_actor bigint,p_order uuid,p_call uuid,p_sdp text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c umma_private.cafe_delivery_calls%rowtype; ctx jsonb; peer bigint; is_caller boolean;
begin
  if p_action='poll' and p_call is null then
    for c in select * from umma_private.cafe_delivery_calls
      where callee=p_actor and callee_device is null and expires_at>now()
        and (p_order is null or order_id=p_order) order by expires_at
    loop
      begin ctx:=umma_private.delivery_call_context(c.order_id,p_actor);
      exception when raise_exception then continue; end;
      if (ctx->>'peer')::bigint=c.caller then
        return jsonb_build_object('ok',true,'call',umma_private.delivery_call_state(c,p_actor,ctx));
      end if;
    end loop;
    return jsonb_build_object('ok',true,'call',null);
  end if;
  if p_action='start' then
    ctx:=umma_private.delivery_call_context(p_order,p_actor);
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
    begin ctx:=umma_private.delivery_call_context(c.order_id,p_actor);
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

revoke all on function umma_private.delivery_call_context(uuid,bigint),
  umma_private.delivery_chat_deadline(public.cafe_orders),
  umma_private.delivery_chat_summary(uuid,bigint,bigint),
  public.cafe_delivery_chat_preview(uuid,bigint),
  public.cafe_courier_chat_inbox(bigint)
from public, anon, authenticated;
grant execute on function public.cafe_delivery_chat_preview(uuid,bigint),
  public.cafe_courier_chat_inbox(bigint) to service_role;
