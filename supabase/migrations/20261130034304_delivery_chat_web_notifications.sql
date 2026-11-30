-- Delivery messages are read in the order-scoped web inbox. Keep the
-- notification record for existing in-app consumers, but never queue it for Telegram.
create or replace function umma_private.chat_notify(m umma_private.delivery_chat_messages)
returns void language sql security definer set search_path = '' as $$
  insert into umma_private.cafe_notifications(order_id,recipient,workspace,kind,title,send_to_bot)
  select m.order_id,m.recipient,case when m.recipient=o.customer_telegram_id then 'customer' else 'courier' end,'chat',
    case when coalesce(p.language,u.language_code) like 'ru%' then 'UMMA · Новое сообщение по заказу №'
         when coalesce(p.language,u.language_code) like 'vi%' then 'UMMA · Tin nhắn mới cho đơn #'
         else 'UMMA · New message for order #' end || o.order_number,false
  from public.cafe_orders o
  join public.telegram_users u on u.telegram_id=m.recipient
  left join umma_private.delivery_chat_profiles p on p.actor=m.recipient
  where o.id=m.order_id and m.recipient in (o.customer_telegram_id,o.courier_telegram_id);
$$;

update umma_private.cafe_notifications
set send_to_bot=false
where kind='chat' and workspace in ('courier','customer') and send_to_bot and sent_at is null;
