-- The Edge function has already verified the private receipt before looking up unread messages.
create function public.cafe_delivery_guest_unread(p_order uuid, p_actor bigint)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer
  from umma_private.delivery_chat_messages m
  join umma_private.delivery_chat_guests g on g.order_id = m.order_id and g.actor = m.guest_recipient
  join public.cafe_orders o on o.id = m.order_id and o.courier_telegram_id = m.telegram_sender
  where m.order_id = p_order and g.actor = p_actor and p_actor < 0
    and o.customer_telegram_id is null and o.order_type = 'delivery'
    and o.created_at >= now() - interval '30 days'
    and m.sent_at is not null and m.read_at is null;
$$;
revoke all on function public.cafe_delivery_guest_unread(uuid,bigint) from public, anon, authenticated;
grant execute on function public.cafe_delivery_guest_unread(uuid,bigint) to service_role;

-- Queue a generic alert on the guest's existing order subscription when a message becomes visible.
create function umma_private.enqueue_courier_message_push()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  insert into umma_private.cafe_push_jobs(subscription_id,payload)
  select s.id, jsonb_build_object('kind','courier_chat','orderId',o.id,'orderNumber',o.order_number)
  from public.cafe_orders o
  join umma_private.cafe_push_subscriptions s on s.order_id=o.id
  where o.id=new.order_id and o.customer_telegram_id is null
    and o.courier_telegram_id=new.telegram_sender and s.expires_at>now();

  if found then perform public.cafe_push_wake(); end if;
  return new;
end;
$$;
revoke all on function umma_private.enqueue_courier_message_push() from public, anon, authenticated;

create trigger courier_message_push_insert
after insert on umma_private.delivery_chat_messages
for each row when (new.sent_at is not null and new.guest_recipient is not null)
execute function umma_private.enqueue_courier_message_push();

create trigger courier_message_push_finish
after update of sent_at on umma_private.delivery_chat_messages
for each row when (old.sent_at is null and new.sent_at is not null and new.guest_recipient is not null)
execute function umma_private.enqueue_courier_message_push();
