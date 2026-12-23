CREATE OR REPLACE FUNCTION public.cafe_recipe_ingredient_catalog(p_actor bigint, p_location uuid)
 RETURNS TABLE(id uuid, name text, base_unit text, image_url text, source text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with allowed as (
    select 1 where umma_private.owner_permission(p_actor,p_location) in ('owner','manager','kitchen')
  ), received as (
    select distinct m.stock_item_id from public.stock_movements m
    where m.location_id=p_location and m.quantity_delta>0 and m.movement_type in ('purchase_in','production_in')
    union
    -- Active raw materials already recorded by physical inventory are selectable even with zero current balance.
    select distinct m.stock_item_id from public.stock_movements m
    join public.stock_items s on s.id=m.stock_item_id
    where m.location_id=p_location and m.quantity_delta>0 and m.movement_type='adjustment_in'
      and s.is_active and s.item_type='raw_material'
    union
    select distinct i.stock_item_id from public.purchase_items i join public.purchase_documents d on d.id=i.purchase_document_id
    where d.location_id=p_location and d.status='posted' and i.quantity>0
  )
  select s.id,s.name_ru,s.base_unit,coalesce(p.image_url,market.image_url),'stock'::text
  from allowed cross join received r join public.stock_items s on s.id=r.stock_item_id
  left join public.products p on p.id=s.linked_product_id
  left join lateral (
    select pr.image_url from public.stock_items ms
      join public.market_product_variants v on v.stock_item_id=ms.id and v.is_active
      join public.products pr on pr.id=v.product_id and pr.is_active
    where ms.market_shared_stock_item_id=s.id and ms.is_active and pr.image_url is not null
    order by pr.name_ru,pr.id limit 1
  ) market on true
  where s.is_active and s.item_type in ('raw_material','semi_finished','finished_good') and s.name_ru !~* '(тест|^B2B)'
  union all
  select m.id,m.name,m.output_unit,null::text,'measurement'::text
    from allowed cross join public.cafe_recipe_measurements m where m.location_id=p_location and m.output_quantity>0
  union all
  select md5(m.id::text||':usable-trim:'||t.ordinality::text)::uuid, t.line->>'name','g'::text,null::text,'measurement'::text
    from allowed cross join public.cafe_recipe_measurements m
    cross join lateral jsonb_array_elements(coalesce(m.prep_breakdown->'trimmings','[]'::jsonb)) with ordinality t(line,ordinality)
    where m.location_id=p_location and m.kind='prep'
  order by 5 desc,2,1
$function$
;
