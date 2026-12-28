CREATE OR REPLACE FUNCTION public.cafe_owner_dashboard(p_actor bigint, p_location uuid, p_days integer, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  dashboard jsonb:=umma_private.cafe_owner_dashboard(p_actor,p_location,p_days);
  kitchen boolean:=dashboard->>'role'='kitchen';
  start_day date:=coalesce(p_day,(now() at time zone 'Asia/Ho_Chi_Minh')::date-(p_days-1));
  receipts jsonb; batches jsonb; standards jsonb; production_report jsonb;
begin
  if not kitchen then
    select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'date',d.purchase_date,'total',d.subtotal_vnd,
      'number',d.document_number,'supplier',coalesce(s.name,d.notes),'hash',inv.file_hash,'rows',
      (select jsonb_agg(jsonb_build_object('itemId',i.stock_item_id,'name',si.name_ru,'unit',si.base_unit,
        'quantity',i.quantity,'cost',i.unit_cost_vnd,'subtotal',i.line_total_vnd) order by i.created_at,i.id)
       from public.purchase_items i join public.stock_items si on si.id=i.stock_item_id where i.purchase_document_id=d.id))
      order by d.purchase_date desc,d.created_at desc,d.id),'[]')
      into receipts from public.purchase_documents d left join public.suppliers s on s.id=d.supplier_id
      left join umma_private.owner_invoices inv on inv.purchase_id=d.id
      where d.location_id=p_location and d.status='posted' and d.purchase_date>=start_day and (p_day is null or d.purchase_date=p_day);
  end if;

  with recorded as (
    select o.id,o.created_at as at,coalesce((o.result->>'date')::date,(o.created_at at time zone 'Asia/Ho_Chi_Minh')::date) as day,
      o.result as result
    from umma_private.owner_operations o where o.location_id=p_location and o.kind='production' and o.result is not null
    union all
    select i.id,coalesce(b.posted_at,b.created_at),b.production_date,
      jsonb_build_object('outputId',i.stock_item_id,'yield',i.quantity,'plannedYield',
        case when n.outputs=1 and b.planned_quantity>0 then b.planned_quantity end,
        'total',case when n.outputs=1 and b.total_cost_vnd>0 then b.total_cost_vnd end,
        'usageBasis',case when n.outputs=1 and n.rows is not null then 'legacy' else 'unknown' end,
        'rows',case when n.outputs=1 then coalesce(n.rows,'[]') else '[]'::jsonb end)
    from public.production_batches b join public.production_batch_items i
      on i.production_batch_id=b.id and i.movement_direction='output'
    cross join lateral (
      select count(*) filter(where x.movement_direction='output') as outputs,
        jsonb_agg(jsonb_build_object('itemId',x.stock_item_id,'quantity',x.quantity,'cost',x.unit_cost_vnd))
          filter(where x.movement_direction='input') as rows
      from public.production_batch_items x where x.production_batch_id=b.id
    ) n where b.location_id=p_location and b.status='posted' and b.production_date>=start_day
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'date',day,'at',at,'result',
    case when kitchen then (result-array['total','packagingCost'])||jsonb_build_object('rows',
      (select coalesce(jsonb_agg(e.value-'cost'),'[]') from jsonb_array_elements(result->'rows') e))
    else result end) order by day desc,at desc,id),'[]')
    into batches from recorded where day>=start_day and (p_day is null or day=p_day);

  select coalesce(jsonb_agg(to_jsonb(r)||umma_private.owner_recipe_snapshot(r.recipe_id)
    order by r.approved_at desc,r.recipe_id desc),'[]') into standards
    from umma_private.owner_recipes r where r.location_id=p_location;

  if p_day is not null and not kitchen then
    dashboard:=dashboard||jsonb_build_object('history',(
      select coalesce(jsonb_agg(jsonb_build_object('result',o.result,'at',o.created_at,'note',o.payload->>'note') order by o.created_at desc),'[]')
      from umma_private.owner_operations o where o.location_id=p_location and o.kind not in ('purchase','production')
        and (o.created_at at time zone 'Asia/Ho_Chi_Minh')::date=p_day
    ));
  end if;
  if dashboard->>'role'='owner' then
  with bounds as (
  select start_day::timestamp at time zone 'Asia/Ho_Chi_Minh' as since,
         (coalesce(p_day,(now() at time zone 'Asia/Ho_Chi_Minh')::date)+1)::timestamp at time zone 'Asia/Ho_Chi_Minh' as until
), events as (
  select (o.created_at at time zone 'Asia/Ho_Chi_Minh')::date as day,
         (i->>'productId')::uuid as product_id,
         (i->>'quantity')::numeric / case when i->>'quantityUnit'='piece' then nullif(umma_private.cafe_stock_piece_count((i->>'productId')::uuid),0) else 1 end as confirmed,
         0::numeric as scheduled, 0::bigint as corrections
  from umma_private.cafe_ready_operations o cross join bounds b
  cross join lateral jsonb_array_elements(o.payload->'items') i
  where o.payload->>'location'=p_location::text and o.payload->>'mode'='add'
    and o.created_at>=b.since and o.created_at<b.until
  union all
  select (m.created_at at time zone 'Asia/Ho_Chi_Minh')::date,m.product_id,
    case when m.note='Партия готова: добавлено порций' then m.quantity else 0 end,
    case when m.note='Партия готова по расписанию: добавлено порций' then m.quantity else 0 end,
    case when m.movement_type='stock_set' and m.note not in ('Готовые порции: add','Партия готова: добавлено порций','Партия готова по расписанию: добавлено порций','Готовые порции: paused','Готовые порции: resume','Готовые порции: preparing') and m.note not like 'AI Управляющий: production_in %' then 1 else 0 end
  from public.cafe_inventory_movements m cross join bounds b
  where m.location_id=p_location and m.created_at>=b.since and m.created_at<b.until and m.movement_type='stock_set'
  union all
  select coalesce((o.result->>'date')::date,(o.created_at at time zone 'Asia/Ho_Chi_Minh')::date),
    s.linked_product_id,(o.result->>'yield')::numeric,0,0
  from umma_private.owner_operations o join public.stock_items s on s.id=(o.result->>'outputId')::uuid
  where o.location_id=p_location and o.kind='production' and s.linked_product_id is not null
    and coalesce((o.result->>'date')::date,(o.created_at at time zone 'Asia/Ho_Chi_Minh')::date) between start_day and coalesce(p_day,(now() at time zone 'Asia/Ho_Chi_Minh')::date)
), grouped as (
  select e.day,e.product_id,p.name_ru as name,
    umma_private.cafe_stock_piece_count(e.product_id) as pieces,
    sum(coalesce(e.confirmed,0)) as confirmed,sum(e.scheduled) as scheduled,sum(e.corrections) as corrections
  from events e join public.products p on p.id=e.product_id
  group by e.day,e.product_id,p.name_ru
  having sum(coalesce(e.confirmed,0))+sum(e.scheduled)+sum(e.corrections)>0
)
select coalesce(jsonb_agg(to_jsonb(g) order by g.day desc,g.name,g.product_id),'[]'::jsonb) into production_report from grouped g;
  end if;
  return dashboard||jsonb_build_object('productionReport',production_report,'receipts',coalesce(receipts,'[]'),'batches',batches,'standards',standards);
end $function$
;
