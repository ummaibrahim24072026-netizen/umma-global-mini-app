-- A product removed from sale can still have ready portions to issue.
-- Preserve the deployed stock handling, including shared piece inventory.
DO $migration$
DECLARE
  routine text := pg_get_functiondef('public.cafe_counter_issue(bigint,uuid,text,jsonb)'::regprocedure);
  old_catalog text := $old$select jsonb_agg(jsonb_build_object('id',p.id,'label',p.name_ru,'quantity',
          floor(greatest(0,coalesce(i.quantity-i.reserved_quantity,0)))) order by p.name_ru)$old$;
  new_catalog text := $new$select jsonb_agg(jsonb_build_object('id',p.id,'label',
          p.name_ru || case when p.weight_value > 0 and p.weight_unit in ('ml','l')
            then ' · ' || trim_scale(p.weight_value)::text || case p.weight_unit when 'ml' then ' мл' else ' л' end
            else '' end,
          'quantity',case when i.is_available and i.ready_stock_confirmed and i.ready_stock_state='ready'
            then floor(greatest(0,i.quantity-i.reserved_quantity)) else 0 end)
          order by p.name_ru,p.weight_unit,p.weight_value,p.id)$new$;
  old_product text := $old$and product_type='cafe' and not catalog_preview and (is_active or reason='waste');$old$;
  old_limit text := $old$if not when_ready and reserve_qty<row_data.quantity then$old$;
  old_bypass text := $old$reason='staff' and exists (select 1 from public.locations where id=p_location and cafe_stock_checks_paused))$old$;
  new_bypass text := $new$reason='staff' and exists (select 1 from public.locations where id=p_location and cafe_stock_checks_paused)
        and not exists (
          select 1 from jsonb_to_recordset(p_data->'items') as item("productId" uuid)
          join public.products p on p.id=item."productId"
          where not p.is_active
        ))$new$;
BEGIN
  IF strpos(routine,old_catalog)=0 OR strpos(routine,old_product)=0 OR strpos(routine,old_limit)=0
    OR (strpos(routine,'stock_bypassed')>0 AND strpos(routine,old_bypass)=0) THEN
    RAISE EXCEPTION 'Unexpected cafe_counter_issue definition';
  END IF;
  routine := replace(routine,old_catalog,new_catalog);
  routine := replace(routine,old_product,$new$and product_type='cafe' and not catalog_preview;$new$);
  routine := replace(routine,old_limit,$new$if (not when_ready or not product.is_active) and reserve_qty<row_data.quantity then
        if not product.is_active then
          raise exception '«%»: доступно % порций. Можно выдать только имеющийся остаток',product.name_ru,reserve_qty;
        end if;$new$);
  routine := replace(routine,old_bypass,new_bypass);
  EXECUTE routine;
END;
$migration$;
