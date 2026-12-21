-- Advisory route classification; not a dispatch authorization.
create function umma_private.erp_city_route_classification(p_actor bigint,p_source text,p_destination text,p_goods_scope text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog
as $$
declare a umma_private.erp_network_outlets%rowtype; b umma_private.erp_network_outlets%rowtype; rule_ok boolean; op_a uuid; op_b uuid;
begin
  if p_actor is null or not exists(select 1 from public.telegram_users where telegram_id=p_actor and is_active and role='super_admin') then
    raise exception 'Owner access required' using errcode='42501'; end if;
  if p_goods_scope is null or p_goods_scope not in ('ingredients_and_production_supplies','retail_goods_and_supplies','prepared_products') then
    raise exception 'Unknown goods flow' using errcode='22023'; end if;
  select * into a from umma_private.erp_network_outlets where code=p_source;
  if not found then raise exception 'Unknown source' using errcode='22023'; end if;
  select * into b from umma_private.erp_network_outlets where code=p_destination;
  if not found then raise exception 'Unknown destination' using errcode='22023'; end if;
  select exists(select 1 from umma_private.erp_city_supply_rules rule
     join umma_private.erp_city_node_roles s on s.city_code=rule.city_code and s.role=rule.source_role and s.node_code=a.code and s.role_status='confirmed'
     join umma_private.erp_city_node_roles d on d.city_code=rule.city_code and d.role=rule.destination_role and d.node_code=b.code and d.role_status='confirmed'
     join umma_private.erp_city_hubs city on city.code=rule.city_code and city.country=a.country and city.city=a.city and city.country=b.country and city.city=b.city
     where rule.goods_scope=p_goods_scope) into rule_ok;
  if not rule_ok or a.status<>'active' or b.status<>'active' or a.location_id is null or b.location_id is null then
    return jsonb_build_object('route_confirmed',false,'accounting_flow','unresolved','reason','unconfirmed_roles_or_location','dispatch_authorized',false);
  end if;
  select operator_id into op_a from umma_private.erp_outlet_operator_periods where outlet_code=a.code and effective_from<=statement_timestamp() and (effective_until is null or effective_until>statement_timestamp());
  select operator_id into op_b from umma_private.erp_outlet_operator_periods where outlet_code=b.code and effective_from<=statement_timestamp() and (effective_until is null or effective_until>statement_timestamp());
  if op_a is null or op_b is null then
    return jsonb_build_object('route_confirmed',true,'accounting_flow','unresolved','reason','unassigned_legal_operator','dispatch_authorized',false);
  end if;
  return jsonb_build_object('route_confirmed',true,'accounting_flow',case when a.location_id=b.location_id then 'internal_area' when op_a=op_b then 'internal_transfer' else 'commercial_supply' end,'dispatch_authorized',false);
end;
$$;
revoke all on function umma_private.erp_city_route_classification(bigint,text,text,text) from public,anon,authenticated,service_role;
grant execute on function umma_private.erp_city_route_classification(bigint,text,text,text) to service_role;
create function public.erp_city_route_classification(p_actor bigint,p_source text,p_destination text,p_goods_scope text)
returns jsonb language sql stable security invoker set search_path=pg_catalog
as $$ select umma_private.erp_city_route_classification(p_actor,p_source,p_destination,p_goods_scope) $$;
revoke all on function public.erp_city_route_classification(bigint,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.erp_city_route_classification(bigint,text,text,text) to service_role;
comment on function public.erp_city_route_classification(bigint,text,text,text) is 'Planning control only, classifies confirmed city roles and legal operator periods. Does not reserve or dispatch goods.';
