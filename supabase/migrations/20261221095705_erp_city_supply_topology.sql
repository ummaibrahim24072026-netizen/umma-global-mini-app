-- City supply topology. Planning metadata only, never a stock ledger.
create table umma_private.erp_city_hubs(
  code text primary key check(code ~ '^[A-Z]{2}-[A-Z0-9]{2,8}$'),
  country text not null check(length(trim(country))>0),
  city text not null check(length(trim(city))>0),
  timezone text not null check(length(trim(timezone))>0),
  currency text not null check(currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default clock_timestamp(),
  unique(country,city)
);
create table umma_private.erp_city_node_roles(
  city_code text not null references umma_private.erp_city_hubs(code) on delete restrict,
  node_code text not null references umma_private.erp_network_outlets(code) on delete restrict,
  role text not null check(role in ('main_warehouse','central_kitchen','cafe_outlet','market_darkstore','market_storage','warehouse_candidate')),
  role_status text not null check(role_status in ('planned','confirmed')),
  note text not null default '' check(length(note)<=500),
  primary key(node_code,role)
);
create index erp_city_node_roles_city on umma_private.erp_city_node_roles(city_code,role);
create table umma_private.erp_city_supply_rules(
  city_code text not null references umma_private.erp_city_hubs(code) on delete restrict,
  source_role text not null,
  destination_role text not null,
  goods_scope text not null,
  primary key(city_code,source_role,destination_role),
  check((source_role,destination_role,goods_scope) in
    (('main_warehouse','central_kitchen','ingredients_and_production_supplies'),
     ('main_warehouse','market_darkstore','retail_goods_and_supplies'),
     ('central_kitchen','cafe_outlet','prepared_products')))
);
alter table umma_private.erp_city_hubs enable row level security;
alter table umma_private.erp_city_node_roles enable row level security;
alter table umma_private.erp_city_supply_rules enable row level security;
revoke all on umma_private.erp_city_hubs,umma_private.erp_city_node_roles,umma_private.erp_city_supply_rules from public,anon,authenticated,service_role;
create function umma_private.erp_city_role_guard()
returns trigger language plpgsql set search_path=pg_catalog
as $$
begin
  if not exists(select 1 from umma_private.erp_city_hubs c join umma_private.erp_network_outlets n on n.code=new.node_code
    where c.code=new.city_code and c.country=n.country and c.city=n.city
    and (new.role_status='planned' or (n.location_id is not null and n.status='active'))) then
    raise exception 'Role must match city and confirmed role needs an active location' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function umma_private.erp_city_role_guard() from public,anon,authenticated,service_role;
create trigger erp_city_role_guard before insert or update on umma_private.erp_city_node_roles
for each row execute function umma_private.erp_city_role_guard();
create function umma_private.erp_city_topology_owner(p_actor bigint)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog
as $$
declare result jsonb;
begin
  if p_actor is null or not exists(select 1 from public.telegram_users u where u.telegram_id=p_actor and u.is_active and u.role='super_admin') then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code',c.code,'country',c.country,'city',c.city,'timezone',c.timezone,'currency',c.currency,
    'nodes',coalesce((select jsonb_agg(jsonb_build_object('code',n.code,'name',n.display_name,'bound',n.location_id is not null,'status',n.status,
      'roles',coalesce((select jsonb_agg(jsonb_build_object('role',r.role,'status',r.role_status,'note',r.note) order by r.role) from umma_private.erp_city_node_roles r where r.city_code=c.code and r.node_code=n.code),'[]'::jsonb)
    ) order by n.code) from umma_private.erp_network_outlets n where n.country=c.country and n.city=c.city and n.status<>'retired'),'[]'::jsonb),
    'routes',coalesce((select jsonb_agg(jsonb_build_object('source_role',r.source_role,'destination_role',r.destination_role,'goods_scope',r.goods_scope) order by r.source_role,r.destination_role)
      from umma_private.erp_city_supply_rules r where r.city_code=c.code),'[]'::jsonb)
  ) order by c.code),'[]'::jsonb) into result from umma_private.erp_city_hubs c;
  return result;
end;
$$;
revoke all on function umma_private.erp_city_topology_owner(bigint) from public,anon,authenticated,service_role;
grant execute on function umma_private.erp_city_topology_owner(bigint) to service_role;
create function public.erp_city_topology_owner(p_actor bigint)
returns jsonb language sql stable security invoker set search_path=pg_catalog
as $$ select umma_private.erp_city_topology_owner(p_actor) $$;
revoke all on function public.erp_city_topology_owner(bigint) from public,anon,authenticated,service_role;
grant execute on function public.erp_city_topology_owner(bigint) to service_role;
comment on function public.erp_city_topology_owner(bigint) is 'Owner planning topology, physical locations and co-located functions. Does not authorize dispatch or configure public ordering.';
