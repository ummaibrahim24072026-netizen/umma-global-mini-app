create or replace function public.cafe_grab_tracking(p_key text)
returns jsonb language sql set search_path='' as $$
 select jsonb_build_object('ok',true,'number',order_number,'orderStatus',status,'stage',grab_delivery->>'stage',
  'trackingUrl',grab_delivery->>'trackingUrl',
  'allingoUrl',coalesce(grab_delivery->>'allingoUrl',
    case when grab_delivery->>'trackingId' ~ '^ALG-[A-Za-z0-9-]{4,40}$'
      then 'https://business.allingo.vn/track/'||(grab_delivery->>'trackingId') end),
  'updatedAt',grab_delivery->>'positionAt',
  'latitude',grab_delivery->'latitude','longitude',grab_delivery->'longitude',
  'timeline',coalesce(grab_delivery->'timeline','[]'::jsonb),
  'checkingPhotos',coalesce(grab_delivery->'checkingPhotos','false'::jsonb))
 from public.cafe_orders
 where p_key ~ '^[a-f0-9]{64}$' and grab_delivery->>'shareKey'=p_key
   and created_at>now()-interval '14 days'
   and payment_status='paid';
$$;
revoke execute on function public.cafe_grab_tracking(text) from public,anon,authenticated;
grant execute on function public.cafe_grab_tracking(text) to service_role;
