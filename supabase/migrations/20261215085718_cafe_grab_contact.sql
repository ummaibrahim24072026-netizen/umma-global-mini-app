create function public.cafe_grab_contact(p_key text)
returns text language sql set search_path='' as $$
 select j.provider_id
 from public.cafe_orders o
 join umma_private.cafe_grab_jobs j on j.order_id=o.id
 where p_key ~ '^[a-f0-9]{64}$'
   and o.grab_delivery->>'shareKey'=p_key
   and o.order_type='delivery' and o.status='ready' and o.payment_status='paid'
   and o.created_at>now()-interval '14 days' and not j.terminal
   and o.grab_delivery->>'stage' in ('assigned','arrived','picked_up','pickup_retry','handover_retry')
   and j.provider_id is not null;
$$;
revoke execute on function public.cafe_grab_contact(text) from public,anon,authenticated;
grant execute on function public.cafe_grab_contact(text) to service_role;
