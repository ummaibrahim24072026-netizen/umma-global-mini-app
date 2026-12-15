create function umma_private.cafe_is_grab_cod(o public.cafe_orders)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(o.source_module='cafe' and o.created_via='customer' and o.order_type='delivery'
   and o.dispatch_mode='manual' and o.payment_method='cash' and o.payment_timing='on_delivery'
   and not o.requires_prepayment,false);
$$;

create function public.cafe_grab_cod_available(p_location uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from umma_private.cafe_grab_locations where location_id=p_location and enabled_at<=now());
$$;
revoke execute on function public.cafe_grab_cod_available(uuid) from public,anon,authenticated;
grant execute on function public.cafe_grab_cod_available(uuid) to service_role;
grant execute on function umma_private.cafe_is_grab_cod(public.cafe_orders) to service_role;

alter table public.cafe_payment_receipts drop constraint cafe_receipt_source;
alter table public.cafe_payment_receipts add constraint cafe_receipt_source check (
 (payment_source='staff' and collected_by_telegram_id is not null)
 or (payment_source='bank_notification' and collected_by_telegram_id is null and payment_method='qr')
 or (payment_source='delivery_provider' and collected_by_telegram_id is null and payment_method='cash')
);

do $migration$
declare
 patch record;
 definition text;
begin
 for patch in select * from (values
   ('public.submit_cafe_guest_delivery_v4(uuid,text,uuid,jsonb,text,text,text,text,text,text,double precision,double precision,text)',
    'if p_payment_method=''cash'' then raise exception ''GREEN_COD_UNAVAILABLE''; end if;',
    'if p_payment_method=''cash'' and not public.cafe_grab_cod_available(p_location_id) then raise exception ''GRAB_COD_UNAVAILABLE''; end if;'),
   ('public.submit_cafe_guest_delivery_v4(uuid,text,uuid,jsonb,text,text,text,text,text,text,double precision,double precision,text)',
    'then raise exception ''GREEN_QUOTE_REQUIRED'';end if;',
    'then raise exception ''GREEN_QUOTE_REQUIRED'';end if;
     if p_payment_method=''cash'' and v_green_quote.grab_service_id is null then raise exception ''GRAB_COD_UNAVAILABLE''; end if;'),
   ('public.submit_cafe_guest_delivery_v4(uuid,text,uuid,jsonb,text,text,text,text,text,text,double precision,double precision,text)',
    'case when p_payment_method=''cash'' then ''nearest'' else ''manual'' end,0,',
    '''manual'',0,'),
   ('umma_private.cafe_grab_enqueue()',
    'or new.payment_status is distinct from ''paid'' or new.preorder_waiting is true',
    'or (new.payment_status is distinct from ''paid'' and not (new.payment_status=''pending'' and umma_private.cafe_is_grab_cod(new)))
     or new.preorder_waiting is true'),
   ('umma_private.cafe_grab_enqueue()',
    '''external_reference'',''umma-''||new.id::text',
    '''cod_amount'',case when umma_private.cafe_is_grab_cod(new) and new.payment_status=''pending'' then new.total_vnd else 0 end,
      ''external_reference'',''umma-''||new.id::text'),
   ('umma_private.cafe_grab_guard()',
    'or new.delivery_address is distinct from old.delivery_address or new.customer_phone is distinct from old.customer_phone',
    'or new.delivery_address is distinct from old.delivery_address or new.customer_phone is distinct from old.customer_phone
        or new.total_vnd is distinct from old.total_vnd or new.payment_method is distinct from old.payment_method
        or new.payment_timing is distinct from old.payment_timing'),
   ('public.cafe_grab_tracking(text)',
    'and payment_status=''paid'';',
    'and (payment_status=''paid'' or (payment_status=''pending'' and umma_private.cafe_is_grab_cod(cafe_orders)));'),
   ('public.cafe_grab_contact(text)',
    'and o.payment_status=''paid''',
    'and (o.payment_status=''paid'' or (o.payment_status=''pending'' and umma_private.cafe_is_grab_cod(o)))')
 ) as patches(signature,old_text,new_text) loop
   definition:=pg_get_functiondef(patch.signature::regprocedure);
   if (length(definition)-length(replace(definition,patch.old_text,'')))<>length(patch.old_text) then
     raise exception 'Expected exactly one patch location for %',patch.signature;
   end if;
   execute replace(definition,patch.old_text,patch.new_text);
 end loop;
end
$migration$;

create or replace function public.cafe_grab_finish(p_order uuid,p_lease uuid,p_provider text,p_view jsonb,p_terminal boolean,p_manual boolean,p_delay integer)
returns void language plpgsql set search_path='' as $$
declare
  o public.cafe_orders;
  target text;
  stage text:=p_view->>'stage';
  collected integer;
begin
 select * into o from public.cafe_orders where id=p_order for update;
 if stage='delivered' and p_provider is not null and o.status='ready'
    and o.payment_status='pending' and umma_private.cafe_is_grab_cod(o) then
   select (payload->>'cod_amount')::integer into collected
   from umma_private.cafe_grab_jobs
   where order_id=p_order and lease=p_lease and not terminal and provider_id=p_provider;
   if collected is distinct from o.total_vnd then
     raise exception 'Grab cash collection amount does not match order';
   end if;
 end if;
 update umma_private.cafe_grab_jobs set provider_id=coalesce(provider_id,p_provider),terminal=p_terminal,
   manual_fallback=p_manual,payload=case when p_terminal then '{}'::jsonb else payload end,
   run_after=now()+make_interval(secs=>greatest(10,least(300,p_delay))),lease=null,lease_until=null
 where order_id=p_order and lease=p_lease and not terminal and (provider_id is null or p_provider is null or provider_id=p_provider);
 if not found or p_view is null then return; end if;
 p_view:=p_view||jsonb_build_object('shareKey',o.grab_delivery->>'shareKey');
 target:=case stage when 'assigned' then 'courier_assigned' when 'arrived' then 'courier_assigned'
   when 'picked_up' then 'picked_up' when 'delivered' then 'delivered' end;
 if stage='delivered' and o.status='ready' and (o.payment_status='paid' or collected>0) then
   if collected>0 then
     insert into public.cafe_payment_receipts(order_id,location_id,payment_method,amount_vnd,receipt_status,note,payment_source)
     values(p_order,o.location_id,'cash',collected,'confirmed','Grab Express: наличные при вручении, выплата Allingo отдельно','delivery_provider');
   end if;
   update public.cafe_orders set grab_delivery=p_view,delivery_status='delivered',green_sm_stage=null,
    status='completed',completed_at=now(),updated_at=now(),payment_status='paid',paid_at=coalesce(o.paid_at,now()) where id=p_order;
   insert into public.cafe_order_events(order_id,actor_telegram_id,from_status,to_status,note)
     values(p_order,null,'ready','completed','Grab Express: доставка подтверждена');
 elsif o.grab_delivery is distinct from p_view then
   if target is null or o.delivery_status=target then
     update public.cafe_orders set grab_delivery=p_view,updated_at=now() where id=p_order;
   else
     update public.cafe_orders set grab_delivery=p_view,delivery_status=target,updated_at=now() where id=p_order;
   end if;
 end if;
end;
$$;
