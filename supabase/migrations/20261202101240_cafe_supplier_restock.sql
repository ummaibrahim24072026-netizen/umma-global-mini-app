alter table public.suppliers add column zalo_phone text;
alter table public.suppliers add column cafe_zalo_auto boolean not null default false;

create table umma_private.cafe_supplier_catalog (
  location_id uuid references public.locations(id),
  supplier_id uuid references public.suppliers(id),
  primary key(location_id,supplier_id)
);
create table umma_private.cafe_supplier_items (
  location_id uuid not null,
  supplier_id uuid not null,
  item_id uuid references public.stock_items(id),
  minimum numeric(14,3),
  target numeric(14,3),
  primary key(location_id,item_id),
  foreign key(location_id,supplier_id) references umma_private.cafe_supplier_catalog(location_id,supplier_id),
  check ((minimum is null and target is null) or (minimum is not null and target is not null and minimum>=0 and target>minimum))
);
create table umma_private.cafe_supplier_alerts (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null,
  supplier_id uuid not null,
  item_id uuid not null,
  balance numeric(14,3) not null,
  quantity numeric(14,3) not null,
  state text not null default 'waiting' check (state in ('waiting','submitted','accepted','rejected','unknown','cancelled','manual')),
  request_id bigint,
  submitted_at timestamptz,
  zalo_message_id text,
  zalo_error text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key(location_id,supplier_id) references umma_private.cafe_supplier_catalog(location_id,supplier_id),
  foreign key(item_id) references public.stock_items(id)
);
create unique index cafe_supplier_alert_open on umma_private.cafe_supplier_alerts(location_id,item_id) where resolved_at is null;
create index cafe_supplier_alert_history on umma_private.cafe_supplier_alerts(location_id,created_at desc);
alter table umma_private.cafe_supplier_catalog enable row level security;
alter table umma_private.cafe_supplier_items enable row level security;
alter table umma_private.cafe_supplier_alerts enable row level security;

create view umma_private.cafe_supplier_stock as
select m.location_id,m.supplier_id,m.item_id,m.minimum,m.target,s.name_ru,s.name_vi,s.base_unit,
  case when w.id is not null or k.item_id is not null then
    greatest(0,coalesce(w.quantity_on_hand-w.quantity_reserved,0)+coalesce(k.quantity,0)) end as balance
from umma_private.cafe_supplier_items m
join public.stock_items s on s.id=m.item_id and s.is_active
join public.suppliers v on v.id=m.supplier_id and v.is_active
left join public.stock_balances w on w.location_id=m.location_id and w.stock_item_id=m.item_id
left join umma_private.owner_kitchen k on k.location_id=m.location_id and k.item_id=m.item_id;
revoke all on umma_private.cafe_supplier_stock from public,anon,authenticated;

create function umma_private.cafe_supplier_zalo_config()
returns table(access_token text,template_id text) language sql stable set search_path='' as $$
  select max(nullif(btrim(decrypted_secret),''))
    filter(where name='umma_supplier_zalo_access_token' and updated_at>now()-interval '24 hours'),
    max(nullif(btrim(decrypted_secret),'')) filter(where name='umma_supplier_zalo_template_id')
  from vault.decrypted_secrets where name in ('umma_supplier_zalo_access_token','umma_supplier_zalo_template_id')
$$;
revoke all on function umma_private.cafe_supplier_zalo_config() from public,anon,authenticated;

create function public.cafe_owner_suppliers(p_actor bigint,p_location uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  role_name text:=umma_private.owner_permission(p_actor,p_location);
  contacts jsonb; alerts jsonb; configured boolean;
begin
  if coalesce(role_name,'') not in ('owner','manager') then raise exception 'Недостаточно прав' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'phone',s.phone,'zaloPhone',s.zalo_phone,
    'auto',s.cafe_zalo_auto,'notes',s.notes,'items',(
      select coalesce(jsonb_agg(to_jsonb(i)-array['location_id','supplier_id'] order by i.name_ru),'[]')
      from umma_private.cafe_supplier_stock i where i.location_id=p_location and i.supplier_id=s.id
    )) order by s.name),'[]') into contacts
  from umma_private.cafe_supplier_catalog c join public.suppliers s on s.id=c.supplier_id and s.is_active
  where c.location_id=p_location;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id),'[]') into alerts from (
    select a.id,a.created_at,a.quantity,a.balance,a.state,a.zalo_error,i.name_ru as item,s.name as supplier,
      i.base_unit,i.name_vi as item_vi,a.resolved_at
    from umma_private.cafe_supplier_alerts a join public.stock_items i on i.id=a.item_id
    join public.suppliers s on s.id=a.supplier_id
    where a.location_id=p_location order by a.created_at desc,a.id limit 60
  ) a;
  select access_token is not null and template_id is not null into configured from umma_private.cafe_supplier_zalo_config();
  return jsonb_build_object('suppliers',contacts,'alerts',alerts,'configured',configured,'canEdit',role_name='owner');
end $$;

create function public.cafe_owner_supplier_save(p_actor bigint,p_location uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  kind text:=p_payload->>'kind';
  sid uuid:=nullif(p_payload->>'id','')::uuid;
  iid uuid:=nullif(p_payload->>'itemId','')::uuid;
  supplier_name text:=btrim(coalesce(p_payload->>'name',''));
  supplier_phone text:=nullif(btrim(p_payload->>'phone'),'');
  zalo text:=nullif(regexp_replace(coalesce(p_payload->>'zaloPhone',''),'[[:space:]().+-]','','g'),'');
  enabled boolean:=coalesce((p_payload->>'auto')::boolean,false);
  item_unit text; min_qty numeric; goal numeric;
begin
  if umma_private.owner_permission(p_actor,p_location) is distinct from 'owner' then raise exception 'Недостаточно прав' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cafe-supplier-reorder',0));
  if kind='contact' then
    if length(supplier_name) not between 1 and 120 or length(coalesce(supplier_phone,''))>40 or
      length(coalesce(p_payload->>'notes',''))>500 then raise exception 'Проверьте название и контакты поставщика'; end if;
    if zalo ~ '^0[0-9]{9}$' then zalo:='84'||substr(zalo,2); end if;
    if zalo is not null and zalo !~ '^84[0-9]{9}$' then raise exception 'Укажите номер Zalo во вьетнамском формате'; end if;
    if enabled and zalo is null then raise exception 'Для автоотправки укажите подтверждённый номер Zalo поставщика'; end if;
    if sid is null then
      select id into sid from public.suppliers where lower(btrim(name))=lower(supplier_name) and is_active order by id limit 1;
      if sid is null then
        insert into public.suppliers(name,phone,zalo_phone,cafe_zalo_auto,notes,created_by_telegram_id)
        values(supplier_name,supplier_phone,zalo,enabled,nullif(btrim(p_payload->>'notes'),''),p_actor) returning id into sid;
      end if;
      insert into umma_private.cafe_supplier_catalog values(p_location,sid) on conflict do nothing;
    else
      if not exists(select 1 from umma_private.cafe_supplier_catalog where location_id=p_location and supplier_id=sid) then
        raise exception 'Поставщик не найден';
      end if;
      if exists(select 1 from public.suppliers where id<>sid and lower(btrim(name))=lower(supplier_name) and is_active) then
        raise exception 'Поставщик с таким названием уже существует';
      end if;
      update public.suppliers set name=supplier_name,phone=supplier_phone,zalo_phone=zalo,cafe_zalo_auto=enabled,
        notes=nullif(btrim(p_payload->>'notes'),''),updated_at=now() where id=sid;
    end if;
  elsif kind in ('link','unlink') then
    if not exists(select 1 from umma_private.cafe_supplier_catalog c join public.suppliers s on s.id=c.supplier_id
      where c.location_id=p_location and c.supplier_id=sid and s.is_active) then raise exception 'Поставщик не найден'; end if;
    if kind='unlink' then
      delete from umma_private.cafe_supplier_items where location_id=p_location and supplier_id=sid and item_id=iid;
    else
      select s.base_unit into item_unit from umma_private.owner_catalog() s
      where s.id=iid and s.item_type in ('raw_material','packaging','other') and s.linked_product_id is null;
      if not found then raise exception 'Выберите закупаемую складскую позицию'; end if;
      if p_payload->>'minimum' is not null or p_payload->>'target' is not null then
        min_qty:=umma_private.owner_quantity(p_payload->>'minimum',item_unit,item_unit,true);
        goal:=umma_private.owner_quantity(p_payload->>'target',item_unit,item_unit,false);
        if min_qty>=goal then raise exception 'Целевой запас должен быть выше минимального'; end if;
      end if;
      insert into umma_private.cafe_supplier_items values(p_location,sid,iid,min_qty,goal)
      on conflict(location_id,item_id) do update set supplier_id=excluded.supplier_id,minimum=excluded.minimum,target=excluded.target;
    end if;
  elsif kind='sent_manually' then
    update umma_private.cafe_supplier_alerts set state='manual'
    where location_id=p_location and id=sid and state in ('waiting','rejected','unknown') and resolved_at is null;
    if not found then raise exception 'Этот дозаказ уже обработан'; end if;
  else raise exception 'Выберите действие с поставщиком';
  end if;
  return public.cafe_owner_suppliers(p_actor,p_location);
end $$;
revoke all on function public.cafe_owner_suppliers(bigint,uuid),public.cafe_owner_supplier_save(bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.cafe_owner_suppliers(bigint,uuid),public.cafe_owner_supplier_save(bigint,uuid,jsonb) to service_role;

create function umma_private.cafe_supplier_restock_tick()
returns void language plpgsql security definer set search_path='' as $$
declare config record; pending record; response record; reply jsonb; new_request bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('cafe-supplier-reorder',0));
  for response in
    select a.id,a.submitted_at,r.id as response_id,r.status_code,r.content,r.timed_out,r.error_msg
    from umma_private.cafe_supplier_alerts a left join net._http_response r on r.id=a.request_id
    where a.state='submitted' and (r.id is not null or a.submitted_at<now()-interval '15 minutes')
  loop
    reply:=case when pg_input_is_valid(coalesce(response.content,''),'jsonb') then response.content::jsonb end;
    update umma_private.cafe_supplier_alerts set
      state=case
        when response.status_code between 200 and 299 and reply->>'error'='0' then 'accepted'
        when response.status_code between 200 and 499 and reply->>'error' ~ '^-?[1-9][0-9]*$' then 'rejected'
        else 'unknown' end,
      zalo_message_id=case when reply->>'error'='0' then reply#>>'{data,msg_id}' end,
      zalo_error=case when reply->>'error' ~ '^-?[1-9][0-9]*$' then left(reply->>'error',32) end
    where id=response.id;
  end loop;
  update umma_private.cafe_supplier_alerts a set resolved_at=now(),
    state=case when a.state='waiting' then 'cancelled' else a.state end
  where a.resolved_at is null and not exists(
    select 1 from umma_private.cafe_supplier_stock s join public.locations l on l.id=s.location_id and l.is_active
    where s.location_id=a.location_id and s.item_id=a.item_id and s.supplier_id=a.supplier_id
      and s.balance<=s.minimum
  );
  insert into umma_private.cafe_supplier_alerts(location_id,supplier_id,item_id,balance,quantity)
  select s.location_id,s.supplier_id,s.item_id,s.balance,s.target-s.balance
  from umma_private.cafe_supplier_stock s join public.locations l on l.id=s.location_id and l.is_active
  where s.balance<=s.minimum
  on conflict (location_id,item_id) where resolved_at is null do nothing;

  select * into config from umma_private.cafe_supplier_zalo_config();
  if config.access_token is null or config.template_id is null then return; end if;
  for pending in
    select a.id,s.balance,s.target-s.balance as quantity,s.name_ru,s.name_vi,s.base_unit,
      v.name as supplier,v.zalo_phone,l.name as location
    from umma_private.cafe_supplier_alerts a join umma_private.cafe_supplier_stock s
      on s.item_id=a.item_id and s.location_id=a.location_id and s.supplier_id=a.supplier_id
    join public.locations l on l.id=s.location_id and l.is_active
    join public.suppliers v on v.id=s.supplier_id and v.cafe_zalo_auto and v.zalo_phone is not null
    where a.state='waiting' and a.resolved_at is null and s.balance<=s.minimum
    order by a.created_at,a.id limit 25
  loop
    new_request:=net.http_post(url:='https://business.openapi.zalo.me/message/template',
      headers:=jsonb_build_object('Content-Type','application/json','access_token',config.access_token),
      timeout_milliseconds:=8000,
      body:=jsonb_build_object('phone',pending.zalo_phone,'template_id',config.template_id,'tracking_id',replace(pending.id::text,'-',''),
        'template_data',jsonb_build_object('supplier',pending.supplier,'item',coalesce(nullif(pending.name_vi,''),pending.name_ru),
          'quantity',trim_scale(pending.quantity)::text,'unit',case pending.base_unit when 'pcs' then 'cái' when 'l' then 'lít' else pending.base_unit end,
          'location',pending.location)));
    update umma_private.cafe_supplier_alerts set state='submitted',request_id=new_request,submitted_at=now(),
      balance=pending.balance,quantity=pending.quantity where id=pending.id;
  end loop;
end $$;
revoke all on function umma_private.cafe_supplier_restock_tick() from public,anon,authenticated;
select cron.schedule('cafe-supplier-restock','*/5 * * * *','select umma_private.cafe_supplier_restock_tick();');

-- OA authorization is provisioned in Vault. Refresh separately so dispatch cannot roll back rotated tokens.
create extension if not exists http with schema umma_private;
revoke all on function umma_private.http(umma_private.http_request) from public,anon,authenticated;
create function umma_private.cafe_supplier_zalo_refresh()
returns void language plpgsql security definer set search_path='' as $$
declare app_id text; app_secret text; refresh_token text; refresh_id uuid; access_id uuid; access_updated timestamptz;
  reply jsonb; result umma_private.http_response;
begin
  perform pg_advisory_xact_lock(hashtextextended('cafe-supplier-reorder',0));
  if not exists(select 1 from public.suppliers s where s.is_active and s.cafe_zalo_auto and s.zalo_phone is not null)
    or not exists(select 1 from vault.decrypted_secrets where name='umma_supplier_zalo_template_id' and btrim(decrypted_secret)<>'') then return; end if;
  select id,updated_at into access_id,access_updated from vault.decrypted_secrets
    where name='umma_supplier_zalo_access_token' and btrim(decrypted_secret)<>'';
  if access_updated>now()-interval '23 hours' then return; end if;
  select id,nullif(btrim(decrypted_secret),'') into refresh_id,refresh_token from vault.decrypted_secrets where name='umma_supplier_zalo_refresh_token';
  select nullif(btrim(decrypted_secret),'') into app_id from vault.decrypted_secrets where name='umma_supplier_zalo_app_id';
  select nullif(btrim(decrypted_secret),'') into app_secret from vault.decrypted_secrets where name='umma_supplier_zalo_app_secret';
  if refresh_token is null or app_id is null or app_secret is null then return; end if;
  perform set_config('http.curlopt_timeout_msec','8000',true);
  begin
    result:=umma_private.http(('POST','https://oauth.zaloapp.com/v4/oa/access_token',
      array[umma_private.http_header('secret_key',app_secret)],'application/x-www-form-urlencoded',
      umma_private.urlencode(jsonb_build_object('refresh_token',refresh_token,'app_id',app_id,'grant_type','refresh_token')))::umma_private.http_request);
  exception when others then
    raise warning 'Zalo OA token refresh: transport failure';
    return;
  end;
  if result.status<>200 or not pg_input_is_valid(coalesce(result.content,''),'jsonb') then
    raise warning 'Zalo OA token refresh: request rejected';
    return;
  end if;
  reply:=result.content::jsonb;
  if nullif(reply->>'access_token','') is null or nullif(reply->>'refresh_token','') is null then
    raise warning 'Zalo OA token refresh: authorization invalid';
    return;
  end if;
  if access_id is null then
    select id into access_id from vault.decrypted_secrets where name='umma_supplier_zalo_access_token';
  end if;
  if access_id is null then
    perform vault.create_secret(reply->>'access_token','umma_supplier_zalo_access_token');
  else
    perform vault.update_secret(access_id,reply->>'access_token');
  end if;
  perform vault.update_secret(refresh_id,reply->>'refresh_token');
end $$;
revoke all on function umma_private.cafe_supplier_zalo_refresh() from public,anon,authenticated;
select cron.schedule('cafe-supplier-zalo-refresh','2,17,32,47 * * * *','select umma_private.cafe_supplier_zalo_refresh();');

-- Initial catalog supplied by the owner. No threshold, contact, or stock quantity is inferred.
do $$
declare venue uuid; supplier_row record; sid uuid;
begin
  select id into venue from public.locations where name='HALAL UMMA' and location_type='cafe' and is_active order by id limit 1;
  if venue is null then return; end if;
  insert into public.stock_items(name_ru,name_vi,item_type,base_unit)
  select seed.* from (values ('Бутылки 0,5 л','Chai 500 ml','packaging','pcs'),
    ('Стаканы пластиковые','Ly nhựa','packaging','pcs'),('Рис басмати','Gạo basmati','raw_material','kg')) seed(name_ru,name_vi,item_type,base_unit)
  where not exists(select 1 from public.stock_items s where s.is_active and lower(s.name_ru)=lower(seed.name_ru));
  for supplier_row in
    select * from (values
      ('ММ Маркет','Фрукты',array[]::text[]),
      ('Чадам','Овощи',array['Огурцы','Помидоры','Капуста белокочанная','Морковь неочищенная','Свёкла','Дайкон']),
      ('Поставщик бутылок','Бутылки 0,5 л',array['Бутылки 0,5 л']),
      ('Поставщик упаковки','Пакеты, контейнеры, салфетки, пластиковые ложки и стаканы',
        array['Пакеты-майки','Пакеты для самсы','Пакеты для лепёшки','Контейнеры для еды, 750 мл','Салфетки бумажные','Салфетки влажные','Ложки пластиковые','Стаканы пластиковые']),
      ('Винамилк','Молоко',array['Молоко коровье']),
      ('Басмати','Рис, зира и нут',array['Рис басмати','Зира','Нут'])
    ) as seed(name,notes,item_names)
  loop
    select id into sid from public.suppliers s where lower(btrim(s.name))=lower(supplier_row.name) and s.is_active order by id limit 1;
    if sid is null then insert into public.suppliers(name,notes) values(supplier_row.name,supplier_row.notes) returning id into sid; end if;
    insert into umma_private.cafe_supplier_catalog values(venue,sid) on conflict do nothing;
    insert into umma_private.cafe_supplier_items(location_id,supplier_id,item_id)
    select venue,sid,i.id from umma_private.owner_catalog() i
    where i.name_ru=any(supplier_row.item_names) and i.item_type in ('raw_material','packaging','other')
    on conflict do nothing;
  end loop;
end $$;
notify pgrst,'reload schema';
