-- The counter RPC runs with the service role and reads the shared manti stock mapping.
GRANT SELECT ON TABLE umma_private.cafe_stock_pieces TO service_role;
GRANT EXECUTE ON FUNCTION umma_private.cafe_stock_product(uuid),
  umma_private.cafe_stock_factor(uuid) TO service_role;

-- Record whether stock was bypassed when the meal was created. Existing issues
-- and issues from other locations retain their original stock behavior.
ALTER TABLE public.cafe_counter_issues
  ADD COLUMN stock_bypassed boolean NOT NULL DEFAULT false;

DO $migration$
DECLARE
  source text := pg_get_functiondef('public.cafe_counter_issue(bigint,uuid,text,jsonb)'::regprocedure);
  patch record;
BEGIN
  FOR patch IN
    SELECT * FROM (VALUES
      ($old$'id',o.id,'kind',o.kind,'destination',o.destination,'status',o.status,$old$,
       $new$'id',o.id,'kind',o.kind,'destination',o.destination,'status',o.status,
          'stockBypassed',o.stock_bypassed,$new$, 1),
      ($old$recipient_actor_id,note,status,issued_at,request_payload)$old$,
       $new$recipient_actor_id,note,status,issued_at,request_payload,stock_bypassed)$new$, 1),
      ($old$case when not when_ready then now() end,p_data)
      on conflict$old$,
       $new$case when not when_ready then now() end,p_data,
        reason='staff' and exists (select 1 from public.locations where id=p_location and cafe_stock_checks_paused))
      on conflict$new$, 1),
      ($old$      select * into stock from public.inventory where location_id=p_location and product_id=umma_private.cafe_stock_product(product.id) for update;$old$,
       $new$      if operation.stock_bypassed then
        insert into public.cafe_counter_issue_items(issue_id,product_id,label,quantity,reserved,unit_price_vnd)
          values(record_id,product.id,product.name_ru,row_data.quantity,0,coalesce(product.price_vnd,0));
        continue;
      end if;
      select * into stock from public.inventory where location_id=p_location and product_id=umma_private.cafe_stock_product(product.id) for update;$new$, 1),
      ($old$for line in select * from public.cafe_counter_issue_items where issue_id=record_id order by umma_private.cafe_stock_product(product_id), product_id loop$old$,
       $new$for line in select * from public.cafe_counter_issue_items where issue_id=record_id and not operation.stock_bypassed
      order by umma_private.cafe_stock_product(product_id), product_id loop$new$, 3),
      ($old$if operation.status='issued' and p_data->>'restore' is distinct from 'true' then$old$,
       $new$if operation.status='issued' and not operation.stock_bypassed and p_data->>'restore' is distinct from 'true' then$new$, 1)
    ) AS patches(old_text, new_text, expected_count)
  LOOP
    IF length(source) - length(replace(source, patch.old_text, ''))
      <> length(patch.old_text) * patch.expected_count THEN
      RAISE EXCEPTION 'Unexpected counter issue routine: %', patch.old_text;
    END IF;
    source := replace(source, patch.old_text, patch.new_text);
  END LOOP;
  EXECUTE source;
END
$migration$;
