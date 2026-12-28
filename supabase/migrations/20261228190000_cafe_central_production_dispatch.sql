-- Separate central kitchen finished stock from sellable stock without moving existing balances.
-- Explicit dispatch is atomic and idempotent; existing stock/sales remain intact.
create table umma_private.central_kitchens (location_id uuid primary key references public.locations(id));
alter table umma_private.central_kitchens enable row level security;
revoke all on umma_private.central_kitchens from public,anon,authenticated;

do $patch$
declare src text; a text;
begin
  select pg_get_functiondef('umma_private.owner_change(uuid,public.stock_items,text,numeric,numeric,numeric,text,uuid,bigint,text)'::regprocedure) into src;
  a := ' or (p_area=''kitchen'' and p_item.item_type=''finished_good'')';
  if strpos(src,a)=0 or strpos(src,'if product is not null then')=0 then raise exception 'Unsupported stock function'; end if;
  src:=replace(src,a,'');
  src:=replace(src,'if product is not null then','if product is not null and p_area=''main'' then');
  src:=replace(src,'p_kind=''production_in''','p_kind in (''production_in'',''transfer_in'')');
  execute src;
end $patch$;

create function umma_private.owner_dispatch(p_actor bigint,p_location uuid,p_key uuid,p_payload jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  v_role text:=umma_private.owner_permission(p_actor,p_location);
  destination uuid:=(p_payload->>'destinationId')::uuid;
  lines jsonb:=p_payload->'lines'; line jsonb; item public.stock_items%rowtype;
  prev umma_private.owner_operations%rowtype; qty numeric; debit jsonb; credit jsonb;
  entries jsonb:='[]'; v_result jsonb;
begin
  if v_role is null or not exists(select 1 from umma_private.central_kitchens where location_id=p_location) then raise exception 'Нет доступа к центральной кухне' using errcode='42501'; end if;
  if p_key is null or coalesce(p_payload->>'source','')<>'manual' or
    coalesce(jsonb_typeof(lines),'')<>'array' or jsonb_array_length(lines) not between 1 and 150
    or destination is null then raise exception 'Выберите точку и продукцию'; end if;
  if not exists(select 1 from public.locations where id=destination and is_active
    and ready_stock_enabled and location_type in ('cafe','restaurant')) then
    raise exception 'Точка продаж недоступна';
  end if;
  if (select count(distinct value->>'itemId') from jsonb_array_elements(lines))<>jsonb_array_length(lines)
    then raise exception 'Позиция повторяется'; end if;
  -- All owner operations use this lock. Sort both locations to avoid reverse-transfer deadlocks.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('owner-manager:'||least(p_location,destination),0));
  if p_location<>destination then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('owner-manager:'||greatest(p_location,destination),0));
  end if;
  select * into prev from umma_private.owner_operations where id=p_key;
  if found then
    if (prev.actor,prev.location_id,prev.payload) is distinct from (p_actor,p_location,p_payload)
      then raise exception 'Ключ запроса уже использован'; end if;
    return case when v_role='kitchen' then prev.result-'rows' else prev.result end;
  end if;
  insert into umma_private.owner_operations(id,location_id,actor,kind,payload)
    values(p_key,p_location,p_actor,'dispatch',p_payload);
  for line in select value from jsonb_array_elements(lines) order by value->>'itemId' loop
    select * into item from umma_private.owner_catalog() where id=(line->>'itemId')::uuid
      and item_type='finished_good' and linked_product_id is not null;
    if not found then raise exception 'Выберите готовое блюдо меню'; end if;
    qty:=umma_private.owner_quantity(line->>'quantity',line->>'unit',item.base_unit,false);
    debit:=umma_private.owner_change(p_location,item,'kitchen',-qty,null,null,'transfer_out',p_key,p_actor,'Передача на точку '||destination);
    credit:=umma_private.owner_change(destination,item,'main',qty,null,(debit->>'cost')::numeric,'transfer_in',p_key,p_actor,'Приём из кухни '||p_location);
    entries:=entries||jsonb_build_array(jsonb_build_object('itemId',item.id,'quantity',qty,'unit',item.base_unit,
      'remainingKitchen',debit->'quantity','pointBalance',credit->'quantity','cost',debit->'cost'));
  end loop;
  v_result:=jsonb_build_object('id',p_key,'kind','dispatch','destinationId',destination,'rows',entries,'postedAt',clock_timestamp());
  update umma_private.owner_operations set result=v_result where id=p_key;
  return case when v_role='kitchen' then v_result-'rows' else v_result end;
end $$;
revoke all on function umma_private.owner_dispatch(bigint,uuid,uuid,jsonb) from public,anon,authenticated;

do $patch$
declare src text; a text;
begin
  select pg_get_functiondef('public.cafe_owner_post(bigint,uuid,uuid,jsonb)'::regprocedure) into src;
  a:='case when item.item_type=''semi_finished'' then ''kitchen'' else ''main'' end';
  if strpos(src,a)=0 then raise exception 'Unsupported production function'; end if;
  src:=replace(src,a,'case when item.item_type=''semi_finished'' or (p_payload->>''outputArea''=''kitchen'' and exists(select 1 from umma_private.central_kitchens where location_id=p_location)) then ''kitchen'' else ''main'' end');
  a:='  if v_role is null then';
  if strpos(src,a)=0 then raise exception 'Unsupported owner permissions'; end if;
  src:=replace(src,a,'  if action_kind=''dispatch'' then return umma_private.owner_dispatch(p_actor,p_location,p_key,p_payload); end if;'||chr(10)||a);
  -- Include kitchen-side finished balances in full counts whenever such balances exist.
  a:='s.item_type<>''finished_good'' and not exists';
  if strpos(src,a)=0 then raise exception 'Unsupported count function'; end if;
  src:=replace(src,a,'(s.item_type<>''finished_good'' or exists(select 1 from umma_private.owner_kitchen k where k.location_id=p_location and k.item_id=s.id and k.quantity>0)) and not exists');
  execute src;
end $patch$;

do $patch$
declare src text; a text;
begin
  select pg_get_functiondef('public.cafe_owner_dashboard(bigint,uuid,integer,date)'::regprocedure) into src;
  a:='  return dashboard||jsonb_build_object(';
  if strpos(src,a)=0 then raise exception 'Unsupported dashboard'; end if;
  src:=replace(src,a,$new$
  dashboard:=dashboard||jsonb_build_object('centralDispatch',exists(select 1 from umma_private.central_kitchens where location_id=p_location),'dispatchTargets',(
    select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.name) order by l.name),'[]')
    from public.locations l where l.is_active and l.ready_stock_enabled and l.location_type in ('cafe','restaurant')
  ));
$new$||a);
  -- Distribution is not production and must not appear as a stock correction.
  src:=replace(src,'and m.note not like ''AI Управляющий: production_in %''',
    'and m.note not like ''AI Управляющий: production_in %'' and m.note not like ''AI Управляющий: transfer_in %''');
  execute src;
end $patch$;
notify pgrst,'reload schema';
