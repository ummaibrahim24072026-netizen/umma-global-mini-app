-- Read-only readiness overview for authenticated network owner.
-- Existing accounting tables remain the only source of stock data.
create or replace function umma_private.erp_network_readiness(p_actor bigint)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog
as $$
declare result jsonb;
begin
  if p_actor is null or not exists (
    select 1 from public.telegram_users
    where telegram_id = p_actor and is_active and role = 'super_admin'
  ) then
    raise exception 'Network owner access required' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.country,r.city,r.name),'[]'::jsonb)
  into result
  from (
    select l.id as location_id,l.name,l.country,l.city,l.location_type,l.is_active,
      l.cafe_stock_checks_paused,
      (select count(*) from public.stock_balances b where b.location_id=l.id and b.quantity_on_hand>0) as positive_stock_items,
      (select count(*) from public.stock_balances b join public.stock_items s on s.id=b.stock_item_id
       where b.location_id=l.id and b.quantity_on_hand>0 and s.item_type='finished_good' and s.linked_product_id is null) as unlinked_finished_stock_items,
      (select count(*) from umma_private.owner_recipes a where a.location_id=l.id) as approved_owner_recipes,
      (select max(o.created_at) from umma_private.owner_operations o where o.location_id=l.id and o.kind='count') as last_recorded_count,
      (select max(d.saved_at) from umma_private.cafe_opening_drafts d where d.location_id=l.id) as last_opening_draft,
      (select count(*) from public.production_batches b where b.location_id=l.id and b.status='posted') as posted_production_batches,
      (select count(*) from umma_private.owner_operations o where o.location_id=l.id and o.kind='production') as recorded_owner_production_operations,
      (select count(*) from public.stock_balances b where b.location_id=l.id and b.quantity_on_hand < b.quantity_reserved) as reservation_violations
    from public.locations l
  ) r;
  return jsonb_build_object('as_of',statement_timestamp(),'locations',result);
end;
$$;
revoke all on function umma_private.erp_network_readiness(bigint) from public, anon, authenticated, service_role;
grant execute on function umma_private.erp_network_readiness(bigint) to service_role;

create or replace function public.erp_network_readiness(p_actor bigint)
returns jsonb language sql stable security invoker
set search_path = pg_catalog
as $$ select umma_private.erp_network_readiness(p_actor) $$;
revoke all on function public.erp_network_readiness(bigint) from public, anon, authenticated, service_role;
grant execute on function public.erp_network_readiness(bigint) to service_role;
comment on function public.erp_network_readiness(bigint) is 'Service-only, owner-authorized network readiness snapshot; read-only, not a financial or physical-stock certification.';
