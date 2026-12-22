alter table public.cafe_recipe_measurements add column prep_breakdown jsonb;
alter table public.cafe_recipe_measurements drop constraint cafe_recipe_measurements_output_quantity_check;
alter table public.cafe_recipe_measurements add constraint cafe_recipe_measurements_output_quantity_check check (output_quantity <= 1000000 and (output_quantity > 0 or (kind='prep' and output_quantity=0 and prep_breakdown is not null)));
create function public.cafe_recipe_prep_balance_valid(p_inputs jsonb,p_quantity numeric,p_unit text,p_breakdown jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare gross numeric; net numeric; waste numeric; spoiled numeric; trim_total numeric:=0; line jsonb; method text;
begin
  if jsonb_typeof(p_breakdown) is distinct from 'object' or jsonb_typeof(p_inputs) is distinct from 'array' or jsonb_array_length(p_inputs)<>1 then return false; end if;
  if p_inputs->0->>'unit' not in ('kg','g') or p_unit not in ('kg','g') or p_inputs->0->>'state' is distinct from 'raw' then return false; end if;
  if jsonb_typeof(p_breakdown->'wasteG') is distinct from 'number' or jsonb_typeof(p_breakdown->'spoilageG') is distinct from 'number' or jsonb_typeof(p_breakdown->'trimmings') is distinct from 'array' or jsonb_typeof(p_breakdown->'spoilageReason') is distinct from 'string' then return false; end if;
  gross:=(p_inputs->0->>'quantity')::numeric * case when p_inputs->0->>'unit'='kg' then 1000 else 1 end;
  net:=p_quantity * case when p_unit='kg' then 1000 else 1 end;
  waste:=(p_breakdown->>'wasteG')::numeric; spoiled:=(p_breakdown->>'spoilageG')::numeric; method:=p_breakdown->>'wasteMethod';
  if gross is null or gross<=0 or net<0 or net>gross or waste<0 or spoiled<0 or method is null or method not in ('calculated','weighed') or jsonb_array_length(p_breakdown->'trimmings')>20 then return false; end if;
  if char_length(p_breakdown->>'spoilageReason')>500 or (spoiled>0 and char_length(btrim(p_breakdown->>'spoilageReason'))=0) then return false; end if;
  for line in select value from jsonb_array_elements(p_breakdown->'trimmings') loop
    if jsonb_typeof(line->'name') is distinct from 'string' or char_length(btrim(line->>'name')) not between 1 and 160 or jsonb_typeof(line->'quantityG') is distinct from 'number' or (line->>'quantityG')::numeric<=0 then return false; end if;
    trim_total:=trim_total+(line->>'quantityG')::numeric;
  end loop;
  if net+spoiled+trim_total>gross then return false; end if;
  return abs(gross-net-waste-spoiled-trim_total)<=case when method='calculated' then 0.001 else 1 end;
exception when others then return false;
end;
$$;
revoke all on function public.cafe_recipe_prep_balance_valid(jsonb,numeric,text,jsonb) from public,anon,authenticated;
grant execute on function public.cafe_recipe_prep_balance_valid(jsonb,numeric,text,jsonb) to service_role;
alter table public.cafe_recipe_measurements add constraint cafe_recipe_measurements_prep_breakdown_check check (prep_breakdown is null or (kind='prep' and public.cafe_recipe_prep_balance_valid(inputs,output_quantity,output_unit,prep_breakdown)));
create or replace function public.cafe_recipe_ingredient_catalog(p_actor bigint,p_location uuid)
returns table(id uuid,name text,base_unit text,image_url text,source text)
language sql stable security invoker set search_path='' as $$
  with allowed as (
    select 1 where umma_private.owner_permission(p_actor,p_location) in ('owner','manager','kitchen')
  ), received as (
    select distinct m.stock_item_id from public.stock_movements m
    where m.location_id=p_location and m.quantity_delta>0 and m.movement_type in ('purchase_in','production_in')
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
$$;
revoke all on function public.cafe_recipe_ingredient_catalog(bigint,uuid) from public,anon,authenticated;
grant execute on function public.cafe_recipe_ingredient_catalog(bigint,uuid) to service_role;
