alter table public.cafe_orders add column grab_delivery jsonb;
create unique index cafe_grab_share_key on public.cafe_orders ((grab_delivery->>'shareKey'))
  where (grab_delivery->>'shareKey') is not null;

create table umma_private.cafe_grab_locations (
  location_id uuid primary key references public.locations(id),
  enabled_at timestamptz,
  pickup_phone text not null check (pickup_phone ~ '^(\+84|0)[0-9]{9,10}$'),
  weight_kg numeric not null check (weight_kg > 0 and weight_kg <= 20),
  length_cm integer not null check (length_cm between 1 and 60),
  width_cm integer not null check (width_cm between 1 and 60),
  height_cm integer not null check (height_cm between 1 and 60),
  counter_max_fee_vnd integer check (counter_max_fee_vnd between 1 and 1000000)
);
revoke all on umma_private.cafe_grab_locations from public, anon, authenticated;
alter table umma_private.cafe_grab_locations enable row level security;

alter table umma_private.cafe_green_quote_requests add column grab_service_id text;
alter table umma_private.cafe_green_quote_requests add column grab_package jsonb;
alter table umma_private.cafe_green_quote_requests drop constraint cafe_green_quote_requests_check;
alter table umma_private.cafe_green_quote_requests add constraint cafe_green_quote_requests_confirmation_check
 check ((green_cost_vnd is null and confirmed_at is null and confirmed_by is null and grab_service_id is null and grab_package is null)
 or (green_cost_vnd is not null and confirmed_at is not null and
   ((confirmed_by is not null and grab_service_id is null and grab_package is null) or
    (confirmed_by is null and grab_service_id is not null and grab_package is not null))));

create table umma_private.cafe_grab_jobs (
  order_id uuid primary key references public.cafe_orders(id) on delete restrict,
  payload jsonb not null,
  max_price integer not null check (max_price between 1 and 1000000),
  provider_id text unique,
  run_after timestamptz not null default now(),
  lease uuid,
  lease_until timestamptz,
  first_attempt timestamptz,
  terminal boolean not null default false,
  manual_fallback boolean not null default false
);
create index cafe_grab_pending_jobs on umma_private.cafe_grab_jobs(run_after) where not terminal;
revoke all on umma_private.cafe_grab_jobs from public, anon, authenticated;
alter table umma_private.cafe_grab_jobs enable row level security;

create function umma_private.cafe_grab_package(c umma_private.cafe_grab_locations)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('weight',c.weight_kg,'length',c.length_cm,'width',c.width_cm,'height',c.height_cm);
$$;

create function public.cafe_grab_quote_context(p_key uuid)
returns jsonb language sql set search_path='' as $$
 select jsonb_build_object('pickup',jsonb_build_object('location',jsonb_build_object('lat',l.latitude,'lng',l.longitude)),
  'dropoff',jsonb_build_object('location',jsonb_build_object('lat',q.latitude,'lng',q.longitude)),
  'package',umma_private.cafe_grab_package(c))
 from umma_private.cafe_green_quote_requests q
 join umma_private.cafe_grab_locations c on c.location_id=q.location_id
 join public.locations l on l.id=q.location_id
 where q.request_key=p_key and q.confirmed_at is null and q.expires_at>now()
   and l.is_active and nullif(trim(l.address),'') is not null and l.latitude is not null and l.longitude is not null
   and c.enabled_at is not null and c.enabled_at<=now();
$$;

create function public.cafe_grab_confirm_quote(p_key uuid,p_cost integer,p_service text,p_package jsonb)
returns jsonb language plpgsql set search_path='' as $$
begin
 if p_cost between 1 and 1000000 and p_service ~ '^[a-zA-Z0-9_-]{1,96}$' then
   update umma_private.cafe_green_quote_requests q set green_cost_vnd=p_cost,grab_service_id=p_service,
    grab_package=p_package,confirmed_at=now(),expires_at=now()+interval '10 minutes'
   from umma_private.cafe_grab_locations c
   where q.request_key=p_key and c.location_id=q.location_id and c.enabled_at<=now()
     and p_package=umma_private.cafe_grab_package(c)
     and q.expires_at>now() and q.confirmed_at is null and q.used_order_id is null;
 end if;
 return public.cafe_green_quote_status(p_key);
end;
$$;

create function umma_private.cafe_grab_enqueue()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  c umma_private.cafe_grab_locations;
  l public.locations;
  q umma_private.cafe_green_quote_requests;
  coords text[];
  destination jsonb;
  receiver_phone text;
  cap integer;
  parcel jsonb;
begin
  if new.source_module is distinct from 'cafe' or new.order_type is distinct from 'delivery'
     or new.dispatch_mode is distinct from 'manual' or new.status is distinct from 'ready'
     or new.payment_status is distinct from 'paid' or new.preorder_waiting is true
     or new.courier_telegram_id is not null or new.grab_delivery is not null
     or coalesce(new.green_sm_stage,'awaiting')<>'awaiting'
     or new.green_sm_booking_id is not null or new.green_sm_tracking_url is not null then
    return new;
  end if;

  select * into c from umma_private.cafe_grab_locations where location_id=new.location_id and enabled_at<=now();
  if not found then return new; end if;
  select * into l from public.locations where id=new.location_id and is_active;
  if not found or nullif(trim(l.address),'') is null or l.latitude is null or l.longitude is null then return new; end if;

  select * into q from umma_private.cafe_green_quote_requests where used_order_id=new.id;
  if q.grab_service_id is not null then
    destination:=jsonb_build_object('address_line',q.address,'location',jsonb_build_object('lat',q.latitude,'lng',q.longitude));
    cap:=q.green_cost_vnd;
    parcel:=q.grab_package;
  elsif new.created_via='staff' and new.created_at>=c.enabled_at and c.counter_max_fee_vnd is not null then
    coords:=regexp_match(new.delivery_address,'Точка доставки:[[:blank:]]*(-?[0-9]+[.][0-9]+),[[:blank:]]*(-?[0-9]+[.][0-9]+)[[:blank:]]*$');
    if coords is null then return new; end if;
    destination:=jsonb_build_object('address_line',split_part(new.delivery_address,E'\nТочка доставки:',1),
      'location',jsonb_build_object('lat',coords[1]::numeric,'lng',coords[2]::numeric));
    cap:=c.counter_max_fee_vnd;
    parcel:=umma_private.cafe_grab_package(c);
  else
    return new;
  end if;

  receiver_phone:=regexp_replace(new.customer_phone,'[[:space:]().-]','','g');
  if receiver_phone is null or receiver_phone !~ '^(\+[1-9][0-9]{7,14}|0[0-9]{8,10})$' then
    new.grab_delivery:=jsonb_build_object('stage','failed','canUseManual',true,'reason','recipient_phone');
    return new;
  end if;
  insert into umma_private.cafe_grab_jobs(order_id,payload,max_price) values (
    new.id,
    jsonb_strip_nulls(jsonb_build_object(
      'pickup',jsonb_build_object('contact_name',left(l.name,120),'contact_phone',c.pickup_phone,
        'address_line',l.address,'location',jsonb_build_object('lat',l.latitude,'lng',l.longitude)),
      'dropoff',destination||jsonb_build_object('contact_name',coalesce(nullif(trim(left(new.customer_name,120)),''),'Khách HALAL UMMA'),
        'contact_phone',receiver_phone),
      'package',parcel,'service_id',q.grab_service_id,'estimated_price',q.green_cost_vnd,
      'external_reference','umma-'||new.id::text)),
    cap
  ) on conflict (order_id) do nothing;
  new.grab_delivery:=jsonb_build_object('stage','booking','canUseManual',false,
    'shareKey',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
  return new;
end;
$$;
create trigger zz_cafe_grab_enqueue before update of status,payment_status,preorder_waiting on public.cafe_orders
for each row execute function umma_private.cafe_grab_enqueue();

create function umma_private.cafe_grab_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.grab_delivery is not null and not coalesce((old.grab_delivery->>'canUseManual')::boolean,false) then
   if new.green_sm_booking_id is distinct from old.green_sm_booking_id
      or new.green_sm_tracking_url is distinct from old.green_sm_tracking_url
      or (new.green_sm_stage is distinct from old.green_sm_stage and new.grab_delivery->>'stage' is distinct from 'delivered')
      or new.courier_telegram_id is distinct from old.courier_telegram_id then
     raise exception 'Grab Express уже обрабатывает доставку';
   end if;
   if old.grab_delivery->>'stage'<>'delivered' and new.grab_delivery->>'stage' is distinct from 'delivered'
      and (new.payment_status is distinct from old.payment_status or new.status is distinct from old.status
        or new.delivery_address is distinct from old.delivery_address or new.customer_phone is distinct from old.customer_phone) then
     raise exception 'Заказ передан в Grab Express';
   end if;
 elsif old.grab_delivery is not null and new.green_sm_stage is distinct from old.green_sm_stage then
   new.grab_delivery:=null;
 end if;
 return new;
end;
$$;
create trigger zz_cafe_grab_guard before update on public.cafe_orders
for each row execute function umma_private.cafe_grab_guard();

create function public.cafe_grab_claim(p_lease uuid)
returns jsonb language sql set search_path='' as $$
 with due as (
  select j.order_id from umma_private.cafe_grab_jobs j
  where not j.terminal and j.run_after<=now() and (j.lease_until is null or j.lease_until<=now())
  order by j.run_after for update skip locked limit 1
 )
 update umma_private.cafe_grab_jobs j set lease=p_lease,lease_until=now()+interval '65 seconds'
 from due where j.order_id=due.order_id
 returning jsonb_build_object('orderId',j.order_id,'payload',j.payload,'maxPrice',j.max_price,
  'providerId',j.provider_id,'firstAttempt',j.first_attempt);
$$;

create function public.cafe_grab_prepare(p_order uuid,p_lease uuid,p_service text,p_price integer)
returns boolean language sql set search_path='' as $$
 with prepared as (
  update umma_private.cafe_grab_jobs j set first_attempt=coalesce(j.first_attempt,now()),
   payload=j.payload||jsonb_build_object('service_id',p_service,'estimated_price',p_price)
  where j.order_id=p_order and j.lease=p_lease and j.lease_until>now() and not j.terminal and j.provider_id is null
    and p_price between 1 and j.max_price
    and p_service ~ '^[a-zA-Z0-9_-]{1,96}$'
    and (j.first_attempt is null or (j.payload->>'service_id'=p_service and (j.payload->>'estimated_price')::integer=p_price))
    and exists(select 1 from public.cafe_orders o join umma_private.cafe_grab_locations c on c.location_id=o.location_id
      where o.id=p_order and c.enabled_at<=now())
  returning 1
 ) select exists(select 1 from prepared);
$$;

create function public.cafe_grab_finish(p_order uuid,p_lease uuid,p_provider text,p_view jsonb,p_terminal boolean,p_manual boolean,p_delay integer)
returns void language plpgsql set search_path='' as $$
declare
  o public.cafe_orders;
  target text;
  stage text:=p_view->>'stage';
begin
 select * into o from public.cafe_orders where id=p_order for update;
 update umma_private.cafe_grab_jobs set provider_id=coalesce(provider_id,p_provider),terminal=p_terminal,
   manual_fallback=p_manual,payload=case when p_terminal then '{}'::jsonb else payload end,run_after=now()+make_interval(secs=>greatest(10,least(300,p_delay))),
   lease=null,lease_until=null
 where order_id=p_order and lease=p_lease and not terminal and (provider_id is null or p_provider is null or provider_id=p_provider);
 if not found or p_view is null then return; end if;
 p_view:=p_view||jsonb_build_object('shareKey',o.grab_delivery->>'shareKey');
 target:=case stage when 'assigned' then 'courier_assigned' when 'arrived' then 'courier_assigned'
   when 'picked_up' then 'picked_up' when 'delivered' then 'delivered' end;
 if stage='delivered' and o.status='ready' and o.payment_status='paid' then
   update public.cafe_orders set grab_delivery=p_view,delivery_status='delivered',green_sm_stage=null,
    status='completed',completed_at=now(),updated_at=now() where id=p_order;
   insert into public.cafe_order_events(order_id,actor_telegram_id,from_status,to_status,note)
     values(p_order,null,'ready','completed','Grab Express: доставка подтверждена');
 else
   if o.grab_delivery is distinct from p_view then
     if target is null or o.delivery_status=target then
       update public.cafe_orders set grab_delivery=p_view,updated_at=now() where id=p_order;
     else
       update public.cafe_orders set grab_delivery=p_view,delivery_status=target,updated_at=now() where id=p_order;
     end if;
   end if;
 end if;
end;
$$;

revoke execute on function public.cafe_grab_quote_context(uuid),public.cafe_grab_confirm_quote(uuid,integer,text,jsonb),
 public.cafe_grab_claim(uuid),public.cafe_grab_prepare(uuid,uuid,text,integer),
 public.cafe_grab_finish(uuid,uuid,text,jsonb,boolean,boolean,integer) from public,anon,authenticated;
grant execute on function public.cafe_grab_quote_context(uuid),public.cafe_grab_confirm_quote(uuid,integer,text,jsonb),
 public.cafe_grab_claim(uuid),public.cafe_grab_prepare(uuid,uuid,text,integer),
 public.cafe_grab_finish(uuid,uuid,text,jsonb,boolean,boolean,integer) to service_role;
grant select,update on umma_private.cafe_green_quote_requests to service_role;
grant select on umma_private.cafe_grab_locations to service_role;
grant select,update on umma_private.cafe_grab_jobs to service_role;
grant execute on function umma_private.cafe_grab_package(umma_private.cafe_grab_locations) to service_role;

create function public.cafe_grab_tracking(p_key text)
returns jsonb language sql set search_path='' as $$
 select jsonb_build_object('ok',true,'number',order_number,'orderStatus',status,'stage',grab_delivery->>'stage',
  'trackingUrl',grab_delivery->>'trackingUrl','updatedAt',grab_delivery->>'positionAt',
  'latitude',grab_delivery->'latitude','longitude',grab_delivery->'longitude')
 from public.cafe_orders
 where p_key ~ '^[a-f0-9]{64}$' and grab_delivery->>'shareKey'=p_key
   and created_at>now()-interval '14 days'
   and payment_status='paid';
$$;
revoke execute on function public.cafe_grab_tracking(text) from public,anon,authenticated;
grant execute on function public.cafe_grab_tracking(text) to service_role;

select cron.schedule('umma-cafe-grab-dispatch','* * * * *',$job$
 select net.http_post(
   url:='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-grab-dispatch',
   headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||public.issue_cafe_courier_worker_token()),
   body:='{}'::jsonb,timeout_milliseconds:=60000
 )
 where exists (select 1 from umma_private.cafe_grab_jobs where not terminal and run_after<=now());
$job$);
