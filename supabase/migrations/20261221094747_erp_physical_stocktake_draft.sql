-- Physical stocktake staging only. Canonical ledgers remain unchanged.
create table umma_private.erp_stocktake_drafts (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete restrict,
  count_date date not null,
  revision integer not null default 0 check(revision>=0),
  status text not null default 'draft' check(status in ('draft','reviewed','cancelled')),
  created_by bigint not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique(location_id,count_date)
);
create table umma_private.erp_stocktake_observations (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references umma_private.erp_stocktake_drafts(id) on delete restrict,
  area text not null check(length(trim(area)) between 1 and 100),
  category text not null check(category in ('raw_material','semi_finished','finished_good','retail_goods','packaging','other')),
  item_name text not null check(length(trim(item_name)) between 1 and 180),
  unit text not null check(unit in ('kg','g','l','ml','pcs','portion','pack')),
  quantity numeric(18,3) not null check(quantity>=0 and quantity<=100000000),
  batch_ref text not null default '' check(length(batch_ref)<=120),
  note text not null default '' check(length(note)<=500),
  observed_at timestamptz not null,
  recorded_by bigint not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create unique index erp_stocktake_observations_identity on umma_private.erp_stocktake_observations
  (draft_id,lower(trim(area)),category,lower(trim(item_name)),unit,lower(trim(batch_ref)));
alter table umma_private.erp_stocktake_drafts enable row level security;
alter table umma_private.erp_stocktake_observations enable row level security;
revoke all on umma_private.erp_stocktake_drafts,umma_private.erp_stocktake_observations from public,anon,authenticated,service_role;
create function umma_private.erp_stocktake_draft_owner(p_actor bigint,p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog
as $$
declare d umma_private.erp_stocktake_drafts%rowtype; row_data jsonb; loc uuid; day date; oid uuid; qty numeric; seen_at timestamptz; revision_in integer; result jsonb;
begin
  if p_actor is null or not exists(select 1 from public.telegram_users u where u.telegram_id=p_actor and u.is_active and u.role='super_admin') then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if p_action not in ('prepare','read','save') or jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Invalid request' using errcode='22023'; end if;
  if p_action='prepare' then
    loc:=(p_payload->>'location_id')::uuid; day:=(p_payload->>'count_date')::date;
    if loc is null or day is null or not exists(select 1 from public.locations where id=loc and is_active) then raise exception 'Invalid location/date' using errcode='22023'; end if;
    insert into umma_private.erp_stocktake_drafts(location_id,count_date,created_by) values(loc,day,p_actor) on conflict(location_id,count_date) do nothing;
    select * into d from umma_private.erp_stocktake_drafts where location_id=loc and count_date=day;
  else
    oid:=(p_payload->>'draft_id')::uuid;
    select * into d from umma_private.erp_stocktake_drafts where id=oid for update;
    if not found then raise exception 'Draft not found' using errcode='22023'; end if;
    if p_action='save' then
      revision_in:=(p_payload->>'revision')::integer;
      if d.status<>'draft' or revision_in is distinct from d.revision then raise exception 'Draft revision conflict' using errcode='40001'; end if;
      if jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines') not between 1 and 250 then raise exception 'Invalid lines' using errcode='22023'; end if;
      if (select count(distinct x->>'id') from jsonb_array_elements(p_payload->'lines') x)<>jsonb_array_length(p_payload->'lines') then raise exception 'Duplicate or missing line ID' using errcode='22023'; end if;
      for row_data in select value from jsonb_array_elements(p_payload->'lines') loop
        oid:=(row_data->>'id')::uuid; qty:=(row_data->>'quantity')::numeric; seen_at:=(row_data->>'observed_at')::timestamptz;
        if oid is null or qty is null or qty<>round(qty,3) or qty<0 or qty>100000000 or seen_at is null or seen_at>statement_timestamp() or
          (seen_at at time zone 'Asia/Ho_Chi_Minh')::date<d.count_date or (seen_at at time zone 'Asia/Ho_Chi_Minh')::date>d.count_date+1 then
          raise exception 'Invalid measurement or time' using errcode='22023'; end if;
        insert into umma_private.erp_stocktake_observations(id,draft_id,area,category,item_name,unit,quantity,batch_ref,note,observed_at,recorded_by)
        values(oid,d.id,trim(row_data->>'area'),row_data->>'category',trim(row_data->>'item_name'),row_data->>'unit',qty,trim(coalesce(row_data->>'batch_ref','')),trim(coalesce(row_data->>'note','')),seen_at,p_actor)
        on conflict(id) do update set area=excluded.area,category=excluded.category,item_name=excluded.item_name,unit=excluded.unit,quantity=excluded.quantity,batch_ref=excluded.batch_ref,note=excluded.note,observed_at=excluded.observed_at,recorded_by=excluded.recorded_by,recorded_at=clock_timestamp()
        where erp_stocktake_observations.draft_id=d.id;
        if not found then raise exception 'Line belongs to another draft' using errcode='42501'; end if;
      end loop;
      update umma_private.erp_stocktake_drafts set revision=revision+1,updated_at=clock_timestamp() where id=d.id returning * into d;
    end if;
  end if;
  select jsonb_build_object('draft_id',d.id,'location_id',d.location_id,'count_date',d.count_date,'revision',d.revision,'status',d.status,
    'basis','physical_observations_unposted','lines',coalesce(jsonb_agg(to_jsonb(o) - 'recorded_by' order by o.category,o.area,o.item_name) filter(where o.id is not null),'[]'::jsonb))
  into result from umma_private.erp_stocktake_observations o where o.draft_id=d.id;
  return result;
end;
$$;
revoke all on function umma_private.erp_stocktake_draft_owner(bigint,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function umma_private.erp_stocktake_draft_owner(bigint,text,jsonb) to service_role;
create function public.erp_stocktake_draft_owner(p_actor bigint,p_action text,p_payload jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select umma_private.erp_stocktake_draft_owner(p_actor,p_action,p_payload) $$;
revoke all on function public.erp_stocktake_draft_owner(bigint,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.erp_stocktake_draft_owner(bigint,text,jsonb) to service_role;
comment on function public.erp_stocktake_draft_owner(bigint,text,jsonb) is 'Owner-only unposted physical stocktake observations. Missing lines are unknown, explicit zero is a measurement. Does not change stock, menu, purchases, sales, reservations, or prices.';
