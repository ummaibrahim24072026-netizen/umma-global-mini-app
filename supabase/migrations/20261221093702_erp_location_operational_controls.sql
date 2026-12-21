-- Operational controls by physical location; no financial journal postings.
create function umma_private.erp_location_controls(p_actor bigint,p_days integer)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog
as $$
declare result jsonb; d0 date; d1 date; t0 timestamptz; t1 timestamptz;
begin
  if p_actor is null or not exists(select 1 from public.telegram_users u where u.telegram_id=p_actor and u.is_active and u.role='super_admin') then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if p_days is null or p_days not in (7,30,90) then raise exception 'Invalid period' using errcode='22023'; end if;
  d1 := (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date+1;
  d0 := d1-p_days;
  t0 := d0::timestamp at time zone 'Asia/Ho_Chi_Minh';
  t1 := d1::timestamp at time zone 'Asia/Ho_Chi_Minh';
  with sales as (
    select location_id,count(*) as completed_orders, sum(total_vnd) as completed_order_total_vnd
    from public.cafe_orders where status='completed' and currency='VND' and completed_at>=t0 and completed_at<t1 group by location_id
  ), receipts as (
    select location_id,count(*) as receipt_count,sum(amount_vnd) as confirmed_receipts_vnd
    from public.cafe_payment_receipts where receipt_status='confirmed' and collected_at>=t0 and collected_at<t1 group by location_id
  ), refunds as (
    select location_id,sum(amount_vnd) as recorded_refunds_vnd from public.cafe_order_refunds where refunded_at>=t0 and refunded_at<t1 group by location_id
  ), expenses as (
    select location_id,sum(amount_vnd) as recorded_expenses_vnd,count(*) as expense_count
    from public.operating_expenses where expense_date>=d0 and expense_date<d1 and payment_status<>'cancelled' group by location_id
  ), stock as (
    select location_id,count(*) filter(where quantity_on_hand>0) as positive_items,
      count(*) filter(where quantity_on_hand>0 and coalesce(average_unit_cost_vnd,0)<=0) as missing_cost_items,
      count(*) filter(where quantity_on_hand<0 or quantity_reserved<0 or quantity_reserved>quantity_on_hand) as stock_anomalies,
      sum(quantity_on_hand*average_unit_cost_vnd) filter(where quantity_on_hand>0 and average_unit_cost_vnd>0) as known_stock_value_vnd
    from public.stock_balances group by location_id
  ), nodes as (
    select l.id location_id,n.code,l.name,l.is_active, l.city,l.country, n.status,
      coalesce(p.operating_model,'unassigned') model,o.legal_name
    from public.locations l
    left join umma_private.erp_network_outlets n on n.location_id=l.id
    left join umma_private.erp_outlet_operator_periods p on p.outlet_code=n.code and p.effective_from<=statement_timestamp() and (p.effective_until is null or p.effective_until>statement_timestamp())
    left join umma_private.erp_legal_operators o on o.id=p.operator_id
    union all
    select null::uuid,n.code,n.display_name,false,n.city,n.country,n.status,coalesce(p.operating_model,'unassigned'),o.legal_name
    from umma_private.erp_network_outlets n
    left join umma_private.erp_outlet_operator_periods p on p.outlet_code=n.code and p.effective_from<=statement_timestamp() and (p.effective_until is null or p.effective_until>statement_timestamp())
    left join umma_private.erp_legal_operators o on o.id=p.operator_id
    where n.location_id is null
  )
  select jsonb_build_object('as_of',statement_timestamp(),'from_date',d0,'through_date',d1-1,'currency','VND',
    'basis','physical_location_operational_not_operator_ledger',
    'locations',coalesce(jsonb_agg(jsonb_build_object(
      'location_id',n.location_id,'code',n.code,'name',n.name,'city',n.city,'country',n.country,'active',n.is_active,'status',n.status,
      'current_operating_model',n.model,'current_legal_operator',n.legal_name,
      'metrics',case when n.location_id is null or lower(n.country) not in ('vietnam','việt nam','viet nam','vn','вьетнам') or n.country is null then null else jsonb_build_object(
      'completed_orders',coalesce(s.completed_orders,0),'completed_order_total_vnd',coalesce(s.completed_order_total_vnd,0),
      'receipt_count',coalesce(r.receipt_count,0),'confirmed_receipts_vnd',coalesce(r.confirmed_receipts_vnd,0),
      'recorded_refunds_vnd',coalesce(f.recorded_refunds_vnd,0),
      'recorded_expenses_vnd',coalesce(e.recorded_expenses_vnd,0),'expense_count',coalesce(e.expense_count,0),
      'positive_stock_items',coalesce(k.positive_items,0),'missing_cost_items',coalesce(k.missing_cost_items,0),
      'stock_anomalies',coalesce(k.stock_anomalies,0),'known_stock_value_vnd',coalesce(k.known_stock_value_vnd,0)
      ) end) order by n.is_active desc,n.name,n.location_id), '[]'::jsonb))
  into result from nodes n left join sales s using(location_id) left join receipts r using(location_id)
  left join refunds f using(location_id) left join expenses e using(location_id) left join stock k using(location_id);
  return result;
end;
$$;
revoke all on function umma_private.erp_location_controls(bigint,integer) from public,anon,authenticated,service_role;
grant execute on function umma_private.erp_location_controls(bigint,integer) to service_role;
create function public.erp_location_controls(p_actor bigint,p_days integer)
returns jsonb language sql stable security invoker set search_path=pg_catalog
as $$ select umma_private.erp_location_controls(p_actor,p_days) $$;
revoke all on function public.erp_location_controls(bigint,integer) from public,anon,authenticated,service_role;
grant execute on function public.erp_location_controls(bigint,integer) to service_role;
comment on function public.erp_location_controls(bigint,integer) is 'Owner-only Vietnam operational controls, per physical location; current ownership label is not historical attribution. Date range applies to orders, receipts, refunds and expenses, current stock snapshot separately. Not profit, invoice or financial journal.';
