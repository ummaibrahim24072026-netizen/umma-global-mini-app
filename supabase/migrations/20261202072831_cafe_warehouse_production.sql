-- Extend the shared cafe stock ledger with measured production and versioned standards.
alter table public.recipes alter column product_id drop not null;

create function umma_private.owner_recipe_snapshot(p_recipe uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',r.id,'version',r.version,'yield',r.yield_quantity,'unit',r.yield_unit,
    'rows',coalesce((select jsonb_agg(jsonb_build_object('itemId',i.stock_item_id,'quantity',i.quantity) order by i.stock_item_id)
      from public.recipe_items i where i.recipe_id=r.id),'[]'))
  from public.recipes r where r.id=p_recipe
$$;
revoke all on function umma_private.owner_recipe_snapshot(uuid) from public,anon,authenticated;

create or replace function public.cafe_owner_post(p_actor bigint,p_location uuid,p_key uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<operation>>
declare
  v_role text:=umma_private.owner_permission(p_actor,p_location);
  action_kind text:=p_payload->>'kind'; source text:=p_payload->>'source'; area text;
  lines jsonb:=p_payload->'lines'; inputs jsonb:=coalesce(p_payload->'inputs','[]'::jsonb);
  line jsonb; entries jsonb:='[]'; normalized jsonb:='[]'; item public.stock_items%rowtype;
  prev umma_private.owner_operations%rowtype; change_row jsonb; out_id uuid; v_recipe uuid; v_product uuid;
  production_day date; planned_qty numeric; input_area text; output_change jsonb; usage_basis text;
  standard_snapshot jsonb;
  qty numeric; output_qty numeric; before_qty numeric; cost numeric; raw_cost numeric; mode text;
  total numeric; input_cost numeric:=0; known boolean; used_recipe boolean:=false;
  purchase_id uuid; supplier_id uuid; supplier_name text:=nullif(trim(p_payload->>'supplier'),'');
  invoice_number text:=nullif(trim(p_payload->>'number'),''); part text:=nullif(trim(p_payload->>'part'),'');
  v_hash text:=p_payload->>'hash'; fingerprint text; invoice_date date; line_total numeric;
  base_total numeric:=0; extra_amount numeric; distributed numeric:=0; amount numeric; previous_total numeric:=0;
  full_count boolean:=coalesce((p_payload->>'full')::boolean,false);
  reason text:=left(trim(coalesce(p_payload->>'note','')),500);
begin
  if v_role is null then raise exception 'Нет доступа к этому кафе' using errcode='42501'; end if;
  if p_key is null or coalesce(action_kind,'') not in ('purchase','transfer','production','count','waste','return','recipe','mode','item','reorder')
    or coalesce(source,'') not in ('manual','text','voice','invoice') or (source='invoice' and action_kind<>'purchase') then
    raise exception 'Проверьте параметры документа';
  end if;
  if (action_kind in ('mode','recipe','item','reorder') and v_role<>'owner') or (action_kind in ('count','purchase') and v_role='kitchen') then
    raise exception 'Недостаточно прав для этой операции' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('owner-manager:'||p_location,0));
  select * into prev from umma_private.owner_operations where id=p_key;
  if found then
    if (prev.actor,prev.location_id,prev.payload) is distinct from (p_actor,p_location,p_payload) then
      raise exception 'Ключ запроса уже использован';
    end if;
    return case when v_role='kitchen' then prev.result-array['rows','total','packagingCost'] else prev.result end;
  end if;
  insert into umma_private.owner_operations(id,location_id,actor,kind,payload) values(p_key,p_location,p_actor,action_kind,p_payload);
  if action_kind='mode' then
    if coalesce(p_payload->>'mode','') not in ('A','B','C') then raise exception 'Выберите режим учёта'; end if;
    insert into umma_private.owner_modes values(p_location,p_payload->>'mode') on conflict(location_id) do update set mode=excluded.mode;
  elsif action_kind='item' then
    v_product:=(p_payload->>'productId')::uuid;
    if v_product is not null then
      if not exists(select 1 from public.products p where p.id=v_product and p.product_type='cafe'
        and p.is_active and not p.catalog_preview and p.price_vnd>0) then raise exception 'Выберите активное блюдо меню'; end if;
      insert into public.stock_items(name_ru,name_vi,name_en,item_type,base_unit,linked_product_id,created_by_telegram_id)
        select name_ru,name_vi,name_en,'finished_good','portion',id,p_actor from public.products where id=v_product
        on conflict(linked_product_id) do nothing;
    else
      if length(coalesce(trim(p_payload->>'name'),'')) not between 1 and 120
        or coalesce(p_payload->>'itemType','') not in ('raw_material','semi_finished','finished_good','packaging','other')
        or coalesce(p_payload->>'unit','') not in ('kg','g','l','ml','pcs','portion') then raise exception 'Укажите название, тип и базовую единицу'; end if;
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('owner-catalog:'||lower(trim(p_payload->>'name')),0));
      if exists(select 1 from public.stock_items where lower(trim(name_ru))=lower(trim(p_payload->>'name')) and base_unit=p_payload->>'unit'
        and item_type=p_payload->>'itemType') then raise exception 'Такая позиция уже есть в каталоге'; end if;
      insert into public.stock_items(name_ru,item_type,base_unit,created_by_telegram_id)
        values(trim(p_payload->>'name'),p_payload->>'itemType',p_payload->>'unit',p_actor);
    end if;
  elsif action_kind='reorder' then
    select * into item from umma_private.owner_catalog() where id=(p_payload->>'itemId')::uuid and item_type in ('raw_material','packaging');
    if not found or coalesce(p_payload->>'leadDays','') !~ '^[0-9]{1,2}$' or coalesce(p_payload->>'shelfDays','') !~ '^[0-9]{1,3}$' then
      raise exception 'Проверьте позицию и сроки в днях';
    end if;
    insert into umma_private.owner_reorder values(p_location,item.id,(p_payload->>'leadDays')::int,(p_payload->>'shelfDays')::int)
      on conflict(location_id,item_id) do update set lead_days=excluded.lead_days,shelf_days=excluded.shelf_days;
  else
    if coalesce(jsonb_typeof(lines),'')<>'array' or jsonb_array_length(lines) not between 1 and 350 then
      raise exception 'Заполните позиции документа';
    end if;
    if action_kind<>'purchase' and (select count(distinct (value->>'itemId',coalesce(value->>'area',p_payload->>'area','main')))
      from jsonb_array_elements(lines))<>jsonb_array_length(lines) then raise exception 'Позиция повторяется'; end if;
    if action_kind='count' and full_count and exists(
      select 1 from umma_private.owner_catalog() s where
        not exists(select 1 from jsonb_array_elements(lines) l where l.value->>'itemId'=s.id::text and coalesce(l.value->>'area','main')='main')
        or (s.item_type<>'finished_good' and not exists(select 1 from jsonb_array_elements(lines) l
          where l.value->>'itemId'=s.id::text and l.value->>'area'='kitchen'))
    ) then raise exception 'Для полного пересчёта заполните все позиции, включая нулевые'; end if;
    if action_kind='purchase' then
      invoice_date:=(p_payload->>'date')::date;
      if invoice_date is null or invoice_date>(now() at time zone 'Asia/Ho_Chi_Minh')::date
        or length(coalesce(supplier_name,''))>150 or length(coalesce(invoice_number,''))>100 then
        raise exception 'Проверьте дату, поставщика и номер накладной';
      end if;
      if part is not null then
        if part !~ '^[1-9][0-9]{0,2}$' or invoice_number is null or supplier_name is null then raise exception 'Укажите номер части, поставщика и накладную'; end if;
        invoice_number:=invoice_number||' / часть '||part;
      end if;
      if source='invoice' and (supplier_name is null or coalesce(v_hash,'') !~ '^[a-f0-9]{64}$' or not exists(
        select 1 from storage.objects where bucket_id='cafe-owner-invoices' and name=p_location::text||'/'||v_hash
      )) then raise exception 'Нужны поставщик и оригинал накладной'; end if;
      if exists(select 1 from jsonb_each_text(p_payload) a where a.key in ('discount','delivery','tax','total')
          and a.value !~ '^[0-9]{1,12}$') then raise exception 'Проверьте итоговые суммы'; end if;
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ingredient-purchase:'||p_location,0));
      if supplier_name is not null then
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('owner-supplier:'||lower(supplier_name),0));
        select s.id into supplier_id from public.suppliers s where lower(trim(s.name))=lower(supplier_name) order by s.id limit 1;
        if supplier_id is null then insert into public.suppliers(name) values(supplier_name) returning id into supplier_id; end if;
      end if;
      if invoice_number is not null and supplier_id is not null and exists(
        select 1 from public.purchase_documents d where d.location_id=p_location and d.supplier_id=operation.supplier_id
          and d.purchase_date=invoice_date and lower(trim(d.document_number))=lower(invoice_number) and d.status<>'cancelled'
      ) then raise exception 'Накладная с таким поставщиком, датой и номером уже зарегистрирована'; end if;
      for line in select value from jsonb_array_elements(lines) loop
        select * into item from umma_private.owner_catalog() where id=(line->>'itemId')::uuid
          and linked_product_id is null and item_type in ('raw_material','packaging','other');
        if not found then raise exception 'Выберите сырьё или упаковку для закупки'; end if;
        qty:=umma_private.owner_quantity(line->>'quantity',line->>'unit',item.base_unit,false);
        if coalesce(line->>'unitCost','') !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$' then raise exception 'Укажите цену за исходную единицу'; end if;
        raw_cost:=(line->>'unitCost')::numeric;
        line_total:=round((line->>'quantity')::numeric*raw_cost);
        if line->>'lineTotal' is not null and (line->>'lineTotal')::numeric<>line_total then raise exception 'Сумма строки не совпадает с количеством и ценой'; end if;
        base_total:=base_total+line_total;
        normalized:=normalized||jsonb_build_array(jsonb_build_object('itemId',item.id,'quantity',qty,'subtotal',line_total));
      end loop;
      extra_amount:=coalesce((p_payload->>'delivery')::numeric,0)+coalesce((p_payload->>'tax')::numeric,0)-coalesce((p_payload->>'discount')::numeric,0);
      total:=base_total+extra_amount;
      if total<0 or (base_total=0 and extra_amount<>0) or
        (p_payload->>'total' is not null and (p_payload->>'total')::numeric<>total) then raise exception 'Проверьте скидку, доставку, налог и итог'; end if;
      if source='invoice' then
        select md5(jsonb_build_array(lower(supplier_name),invoice_date,lower(invoice_number),total,
          jsonb_agg(value order by value->>'itemId',value->>'quantity',value->>'subtotal'))::text)
          into fingerprint from jsonb_array_elements(normalized);
        if exists(select 1 from umma_private.owner_invoices i where i.location_id=p_location and
          (i.file_hash=v_hash or i.fingerprint=operation.fingerprint)) then raise exception 'Такая накладная уже проведена'; end if;
      end if;
      insert into public.purchase_documents(location_id,supplier_id,document_number,purchase_date,created_by_telegram_id,notes)
        values(p_location,supplier_id,invoice_number,invoice_date,p_actor,nullif(reason,'')) returning id into purchase_id;
      for line in select value from jsonb_array_elements(normalized) order by value->>'itemId' loop
        qty:=(line->>'quantity')::numeric;
        previous_total:=previous_total+(line->>'subtotal')::numeric;
        amount:=case when base_total=0 then 0 else round(total*previous_total/base_total) end;
        cost:=round((amount-distributed)/qty,4);
        if round(cost*qty)<>amount-distributed then raise exception 'Недостаточно точности для распределения расходов'; end if;
        insert into public.purchase_items(purchase_document_id,stock_item_id,quantity,unit_cost_vnd,line_total_vnd)
          values(purchase_id,(line->>'itemId')::uuid,qty,cost,amount-distributed);
        distributed:=amount;
      end loop;
      perform public.post_purchase_document(purchase_id,p_actor);
      entries:=normalized;
      if source='invoice' then insert into umma_private.owner_invoices values(p_location,v_hash,fingerprint,purchase_id); end if;
    elsif action_kind in ('recipe','production') then
      if jsonb_array_length(lines)<>1 then raise exception 'Укажите одно блюдо или полуфабрикат'; end if;
      line:=lines->0;
      select * into item from umma_private.owner_catalog() where id=(line->>'itemId')::uuid and item_type in ('finished_good','semi_finished');
      if not found then raise exception 'Выберите блюдо или полуфабрикат'; end if;
      out_id:=item.id;
      v_product:=item.linked_product_id;
      output_qty:=umma_private.owner_quantity(line->>'quantity',line->>'unit',item.base_unit,false);
      if jsonb_typeof(inputs)<>'array' or jsonb_array_length(inputs)>80 then raise exception 'Проверьте ингредиенты'; end if;
      if action_kind='production' then
        production_day:=coalesce((p_payload->>'date')::date,(now() at time zone 'Asia/Ho_Chi_Minh')::date);
        if production_day>(now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Дата выпуска ещё не наступила'; end if;
        if p_payload->>'plannedQuantity' is not null then
          planned_qty:=umma_private.owner_quantity(p_payload->>'plannedQuantity',line->>'unit',item.base_unit,false);
        end if;
        input_area:=coalesce(p_payload->>'inputArea','kitchen');
        if input_area not in ('main','kitchen') then raise exception 'Выберите место списания ингредиентов'; end if;
        select r.id into v_recipe from umma_private.owner_recipes a join public.recipes r on r.id=a.recipe_id
          where a.location_id=p_location and a.output_id=out_id order by a.approved_at desc,a.recipe_id desc limit 1;
        if p_payload ? 'standardId' and nullif(p_payload->>'standardId','')::uuid is distinct from v_recipe then
          raise exception 'Техкарта изменилась. Обновите склад и проверьте расход';
        end if;
        if v_recipe is not null then
          standard_snapshot:=umma_private.owner_recipe_snapshot(v_recipe);
        end if;
      end if;
      select m.mode into mode from umma_private.owner_modes m where m.location_id=p_location;
      if action_kind='production' and mode='C' and v_recipe is not null and jsonb_array_length(inputs)=0
        and not (p_payload ? 'inputArea') then
        select coalesce(jsonb_agg(jsonb_build_object('itemId',ri.stock_item_id,'unit',s.base_unit,
            'quantity',round(ri.quantity*output_qty/r.yield_quantity,3))),'[]') into inputs
          from public.recipe_items ri join public.recipes r on r.id=ri.recipe_id
          join public.stock_items s on s.id=ri.stock_item_id where r.id=v_recipe;
        used_recipe:=true;
      end if;
      if action_kind='production' and jsonb_array_length(inputs)=0 and p_payload ? 'inputArea'
        and p_payload->>'usageBasis' is distinct from 'unknown' then
        raise exception 'Укажите расход или выберите выпуск без данных о расходе';
      end if;
      if action_kind='production' then
        usage_basis:=case when jsonb_array_length(inputs)=0 then 'unknown' when used_recipe then 'standard' else 'actual' end;
      end if;
      if (select count(distinct value->>'itemId') from jsonb_array_elements(inputs))<>jsonb_array_length(inputs) then
        raise exception 'Ингредиент повторяется';
      end if;
      if action_kind='recipe' then
        if jsonb_array_length(inputs)=0 then raise exception 'Укажите состав техкарты'; end if;
        if v_product is not null then
          perform 1 from public.products where id=v_product for update;
          insert into public.recipes(product_id,version,yield_quantity,yield_unit,is_active,notes,created_by_telegram_id)
            select v_product,coalesce(max(version),0)+1,output_qty,item.base_unit,true,'Утверждено владельцем',p_actor
            from public.recipes where product_id=v_product returning id into v_recipe;
        else
          insert into public.recipes(product_id,version,yield_quantity,yield_unit,is_active,notes,created_by_telegram_id)
            select null,coalesce(max(r.version),0)+1,output_qty,item.base_unit,true,'Утверждено владельцем',p_actor
            from umma_private.owner_recipes a join public.recipes r on r.id=a.recipe_id
            where a.location_id=p_location and a.output_id=out_id returning id into v_recipe;
        end if;
      end if;
      known:=jsonb_array_length(inputs)>0;
      for line in select value from jsonb_array_elements(inputs) order by value->>'itemId' loop
        select * into item from umma_private.owner_catalog() where id=(line->>'itemId')::uuid
          and linked_product_id is null and item_type<>'finished_good' and id<>out_id;
        if not found then raise exception 'Проверьте ингредиент'; end if;
        qty:=umma_private.owner_quantity(line->>'quantity',line->>'unit',item.base_unit,false);
        if action_kind='recipe' then
          insert into public.recipe_items(recipe_id,stock_item_id,quantity) values(v_recipe,item.id,qty);
        else
          change_row:=umma_private.owner_change(p_location,item,input_area,-qty,null,null,'production_out',p_key,p_actor,'Расход партии');
          cost:=(change_row->>'cost')::numeric;
          known:=known and cost is not null;
          input_cost:=input_cost+qty*coalesce(cost,0);
        end if;
        entries:=entries||jsonb_build_array(jsonb_build_object('itemId',item.id,'quantity',qty,'cost',cost,'category',item.item_type));
      end loop;
      if action_kind='recipe' then
        insert into umma_private.owner_recipes values(v_recipe,p_location,out_id,p_actor,clock_timestamp());
      else
        total:=case when known then round(input_cost,2) end;
        select * into item from umma_private.owner_catalog() where id=out_id;
        output_change:=umma_private.owner_change(p_location,item,case when item.item_type='semi_finished' then 'kitchen' else 'main' end,
          output_qty,null,round(total/output_qty,4),'production_in',p_key,p_actor,'Выпуск партии');
      end if;
    else
      known:=true;
      for line in select value from jsonb_array_elements(lines) order by value->>'itemId',value->>'area' loop
        area:=coalesce(line->>'area',p_payload->>'area','main');
        select * into item from umma_private.owner_catalog() where id=(line->>'itemId')::uuid;
        if not found or (action_kind='transfer' and item.item_type='finished_good') then raise exception 'Проверьте позицию'; end if;
        qty:=umma_private.owner_quantity(line->>'quantity',line->>'unit',item.base_unit,action_kind='count');
        if action_kind='count' then
          before_qty:=(line->>'expected')::numeric;
          change_row:=umma_private.owner_change(p_location,item,area,qty-before_qty,before_qty,null,'count',p_key,p_actor,'Инвентаризация');
        elsif action_kind='transfer' then
          change_row:=umma_private.owner_change(p_location,item,area,-qty,null,null,'transfer_out',p_key,p_actor,'Перемещение');
          perform umma_private.owner_change(p_location,item,case when area='main' then 'kitchen' else 'main' end,
            qty,null,(change_row->>'cost')::numeric,'transfer_in',p_key,p_actor,'Перемещение');
        else
          if reason='' then raise exception 'Укажите причину списания или возврата'; end if;
          change_row:=umma_private.owner_change(p_location,item,area,case when action_kind='return' then qty else -qty end,
            null,null,case when action_kind='return' then 'adjustment_in' else 'waste_out' end,p_key,p_actor,reason);
          cost:=(change_row->>'cost')::numeric;
          known:=known and cost is not null;
          input_cost:=input_cost+qty*coalesce(cost,0);
        end if;
        entries:=entries||jsonb_build_array(change_row);
      end loop;
      total:=case when action_kind='waste' and known then round(input_cost,2) end;
    end if;
  end if;
  update umma_private.owner_operations set result=jsonb_build_object('id',p_key,'kind',action_kind,'rows',entries,'total',total,
    'purchaseId',purchase_id,'outputId',out_id,'yield',output_qty,'usedRecipe',used_recipe,'recipeId',v_recipe,'full',full_count,
    'packagingCost',case when action_kind='production' and known then (
      select coalesce(sum((value->>'quantity')::numeric*(value->>'cost')::numeric),0) from jsonb_array_elements(entries)
        where value->>'category'='packaging') end,
    'date',production_day,'plannedYield',planned_qty,'standard',standard_snapshot,'usageBasis',usage_basis,
    'inputArea',input_area,'openingBalance',output_change->'before','closingBalance',output_change->'quantity',
    'postedAt',clock_timestamp()) where id=p_key returning result into prev.result;
  return case when v_role='kitchen' then prev.result-array['rows','total','packagingCost'] else prev.result end;
end $$;

-- Keep the existing sales, valuation, and observation calculations.
alter function public.cafe_owner_dashboard(bigint,uuid,integer) set schema umma_private;
create function public.cafe_owner_dashboard(p_actor bigint,p_location uuid,p_days integer,p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  dashboard jsonb:=umma_private.cafe_owner_dashboard(p_actor,p_location,p_days);
  kitchen boolean:=dashboard->>'role'='kitchen';
  start_day date:=coalesce(p_day,(now() at time zone 'Asia/Ho_Chi_Minh')::date-(p_days-1));
  receipts jsonb; batches jsonb; standards jsonb;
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
  return dashboard||jsonb_build_object('receipts',coalesce(receipts,'[]'),'batches',batches,'standards',standards);
end $$;
create function public.cafe_owner_dashboard(p_actor bigint,p_location uuid,p_days integer default 7)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.cafe_owner_dashboard(p_actor,p_location,p_days,null)
$$;
revoke all on function public.cafe_owner_dashboard(bigint,uuid,integer),public.cafe_owner_dashboard(bigint,uuid,integer,date) from public,anon,authenticated;
grant execute on function public.cafe_owner_dashboard(bigint,uuid,integer),public.cafe_owner_dashboard(bigint,uuid,integer,date) to service_role;
notify pgrst,'reload schema';
