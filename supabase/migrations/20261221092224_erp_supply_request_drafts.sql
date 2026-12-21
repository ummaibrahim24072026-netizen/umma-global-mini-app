-- Stage 2A: private planned outlets and owner-only supply request drafts.
-- Neither this migration nor the RPC posts a stock movement, reservation, sale or delivery.
create table umma_private.erp_network_outlets (
  code text primary key check (code ~ '^[A-Z]{2}-[A-Z0-9]{2,8}-[0-9]{3,6}$'),
  display_name text not null check (length(trim(display_name)) between 1 and 150),
  country text not null,
  city text not null,
  address text,
  location_id uuid unique references public.locations(id) on delete restrict,
  status text not null default 'planned' check (status in ('planned','active','retired')),
  created_at timestamptz not null default now(),
  check (status <> 'active' or location_id is not null)
);
create table umma_private.erp_supply_drafts (
  id uuid primary key,
  source_location_id uuid not null references public.locations(id) on delete restrict,
  destination_code text not null references umma_private.erp_network_outlets(code) on delete restrict,
  status text not null default 'draft' check (status in ('draft','cancelled')),
  created_by bigint not null references public.telegram_users(telegram_id) on delete restrict,
  original_payload jsonb not null,
  note text not null default '' check(length(note)<=500),
  created_at timestamptz not null default now(),
  cancelled_by bigint references public.telegram_users(telegram_id) on delete restrict,
  cancelled_at timestamptz,
  check ((status='cancelled') = (cancelled_at is not null and cancelled_by is not null))
);
create table umma_private.erp_supply_draft_lines (
  draft_id uuid not null references umma_private.erp_supply_drafts(id) on delete restrict,
  stock_item_id uuid not null references public.stock_items(id) on delete restrict,
  quantity numeric(18,3) not null check (quantity>0 and quantity<=999999999),
  base_unit text not null,
  name_ru text not null,
  name_vi text,
  name_en text,
  primary key(draft_id,stock_item_id)
);
create index erp_supply_drafts_source_idx on umma_private.erp_supply_drafts(source_location_id,created_at desc);
create index erp_supply_drafts_destination_idx on umma_private.erp_supply_drafts(destination_code,created_at desc);
create index erp_supply_draft_lines_item_idx on umma_private.erp_supply_draft_lines(stock_item_id);
alter table umma_private.erp_network_outlets enable row level security;
alter table umma_private.erp_supply_drafts enable row level security;
alter table umma_private.erp_supply_draft_lines enable row level security;
revoke all on umma_private.erp_network_outlets,umma_private.erp_supply_drafts,umma_private.erp_supply_draft_lines from public,anon,authenticated,service_role;

create function umma_private.erp_supply_drafts_owner(p_actor bigint,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog
as $$
declare
  v_id uuid; v_source uuid; v_code text; v_note text; v_lines jsonb;
  v_dest umma_private.erp_network_outlets%rowtype;
  v_saved umma_private.erp_supply_drafts%rowtype;
  v_count int; v_inserted int;
begin
  -- p_actor is supplied exclusively by the verified staff-session Edge service.
  if p_actor is null or not exists(select 1 from public.telegram_users u where u.telegram_id=p_actor and u.role='super_admin' and u.is_active) then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if p_action='list' then
    return jsonb_build_object(
      'outlets',coalesce((select jsonb_agg(to_jsonb(n) order by n.code) from umma_private.erp_network_outlets n where n.status<>'retired'),'[]'::jsonb),
      'sources',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'city',l.city,'country',l.country) order by l.name)
        from public.locations l where l.is_active and l.location_type in ('cafe','restaurant','warehouse')),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name_ru',s.name_ru,'name_vi',s.name_vi,'name_en',s.name_en,'base_unit',s.base_unit) order by s.name_ru)
        from public.stock_items s where s.is_active),'[]'::jsonb),
      'drafts',coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('lines',coalesce((select jsonb_agg(to_jsonb(li) order by li.name_ru) from umma_private.erp_supply_draft_lines li where li.draft_id=d.id),'[]'::jsonb)) order by d.created_at desc)
        from (select id,source_location_id,destination_code,status,note,created_at,cancelled_at from umma_private.erp_supply_drafts order by created_at desc,id limit 50) d),'[]'::jsonb));
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or length(p_payload::text)>50000 then
    raise exception 'Invalid payload' using errcode='22023';
  end if;
  v_id=(p_payload->>'id')::uuid;
  if v_id is null then raise exception 'Request key required' using errcode='22023'; end if;
  if p_action='cancel' then
    select * into v_saved from umma_private.erp_supply_drafts where id=v_id for update;
    if not found then raise exception 'Draft not found' using errcode='22023'; end if;
    if v_saved.status='draft' then
      update umma_private.erp_supply_drafts set status='cancelled',cancelled_by=p_actor,cancelled_at=now() where id=v_id;
    end if;
    return jsonb_build_object('id',v_id,'status','cancelled');
  end if;
  if p_action is distinct from 'create' then raise exception 'Unsupported operation' using errcode='22023'; end if;
  -- Replay identical input even when the catalog has changed since creation.
  select * into v_saved from umma_private.erp_supply_drafts where id=v_id;
  if found then
    if v_saved.original_payload is distinct from p_payload then raise exception 'Request key already used' using errcode='22023'; end if;
    return jsonb_build_object('id',v_id,'status',v_saved.status);
  end if;
  v_source=(p_payload->>'source_location_id')::uuid;
  v_code=p_payload->>'destination_code';
  v_note=coalesce(p_payload->>'note','');
  v_lines=p_payload->'lines';
  if v_source is null or v_code is null or length(v_note)>500 or jsonb_typeof(v_lines) is distinct from 'array' then
    raise exception 'Invalid draft' using errcode='22023';
  end if;
  v_count=jsonb_array_length(v_lines);
  if v_count not between 1 and 100 then raise exception 'Select 1–100 items' using errcode='22023'; end if;
  select * into v_dest from umma_private.erp_network_outlets where code=v_code and status<>'retired' for share;
  if not found or not exists(select 1 from public.locations l where l.id=v_source and l.is_active and l.location_type in ('cafe','restaurant','warehouse')
     and l.country=v_dest.country and l.city=v_dest.city and l.id is distinct from v_dest.location_id) then
    raise exception 'Invalid route' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(v_lines) x where jsonb_typeof(x) is distinct from 'object' or jsonb_typeof(x->'quantity') is distinct from 'number'
    or (x->>'quantity')::numeric <=0 or (x->>'quantity')::numeric>999999999 or round((x->>'quantity')::numeric,3)<>(x->>'quantity')::numeric) then
    raise exception 'Invalid quantity' using errcode='22023';
  end if;
  if (select count(distinct (x->>'stock_item_id')::uuid) from jsonb_array_elements(v_lines)x)<>v_count or
     (select count(*) from jsonb_array_elements(v_lines)x join public.stock_items s on s.id=(x->>'stock_item_id')::uuid and s.is_active)<>v_count then
    raise exception 'Invalid or duplicate item' using errcode='22023';
  end if;
  insert into umma_private.erp_supply_drafts(id,source_location_id,destination_code,created_by,original_payload,note)
    values(v_id,v_source,v_code,p_actor,p_payload,v_note) on conflict(id) do nothing;
  get diagnostics v_inserted=row_count;
  if v_inserted=0 then
    select * into v_saved from umma_private.erp_supply_drafts where id=v_id;
    if v_saved.original_payload is distinct from p_payload then raise exception 'Request key already used' using errcode='22023'; end if;
    return jsonb_build_object('id',v_id,'status',v_saved.status);
  end if;
  insert into umma_private.erp_supply_draft_lines(draft_id,stock_item_id,quantity,base_unit,name_ru,name_vi,name_en)
    select v_id,s.id,(x->>'quantity')::numeric,s.base_unit,s.name_ru,s.name_vi,s.name_en
    from jsonb_array_elements(v_lines)x join public.stock_items s on s.id=(x->>'stock_item_id')::uuid and s.is_active;
  get diagnostics v_inserted=row_count;
  if v_inserted<>v_count then raise exception 'Catalog changed, retry' using errcode='22023'; end if;
  return jsonb_build_object('id',v_id,'status','draft');
end;
$$;
revoke all on function umma_private.erp_supply_drafts_owner(bigint,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function umma_private.erp_supply_drafts_owner(bigint,text,jsonb) to service_role;
create function public.erp_supply_drafts_owner(p_actor bigint,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select umma_private.erp_supply_drafts_owner(p_actor,p_action,p_payload) $$;
revoke all on function public.erp_supply_drafts_owner(bigint,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.erp_supply_drafts_owner(bigint,text,jsonb) to service_role;
comment on function public.erp_supply_drafts_owner(bigint,text,jsonb) is 'Service-only owner draft planning; no stock reservation, transport, dispatch or accounting posting.';
