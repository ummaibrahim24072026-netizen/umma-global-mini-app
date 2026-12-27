alter table public.cafe_counter_issues add column owner_meal boolean not null default false;
update public.cafe_counter_issues o set owner_meal=true where kind='staff' and exists(select 1 from public.telegram_users u where u.telegram_id=o.recipient_actor_id and u.role='super_admin');
alter table public.cafe_counter_issue_items add column meal_cost_vnd numeric, add column meal_cost_source text;
create table umma_private.meal_rates(
  id bigint generated always as identity primary key,
  location_id uuid not null references public.locations(id),
  product_id uuid not null references public.products(id),
  actor_id bigint not null,unit_cost integer not null check(unit_cost>0),issue_id uuid,
  created_at timestamptz not null default now()
);
create index meal_rates_lookup on umma_private.meal_rates(location_id,product_id,id desc);
revoke all on umma_private.meal_rates from public,anon,authenticated;
grant select,insert on umma_private.meal_rates to service_role;
grant execute on function umma_private.owner_ready_cost_current(uuid,uuid) to service_role;
grant select on umma_private.owner_ready_cost to service_role;
CREATE OR REPLACE FUNCTION umma_private.owner_price_ready_movement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if umma_private.cafe_stock_product(new.product_id)<>new.product_id then
    if new.movement_type='sold' then
      insert into umma_private.owner_ready_cost(location_id,product_id,unit_cost,quantity,order_id,event_type)
      select new.location_id,new.product_id,cost*umma_private.cafe_stock_factor(new.product_id),new.quantity,new.order_id,'sale'
      from umma_private.owner_ready_cost_current(new.location_id,umma_private.cafe_stock_product(new.product_id)) as cost
      where cost is not null;
    end if;
    return new;
  end if;
  if new.movement_type not in ('sold','stock_set','adjustment') or not exists(
      select 1 from umma_private.owner_ready_cost c where c.location_id=new.location_id and c.product_id=new.product_id
        and c.event_type='valuation'
    ) then return new; end if;
  if new.movement_type='sold' then
    insert into umma_private.owner_ready_cost(location_id,product_id,unit_cost,quantity,order_id,event_type)
      values(new.location_id,new.product_id,umma_private.owner_ready_cost_current(new.location_id,new.product_id),new.quantity,new.order_id,'sale');
  elsif coalesce(new.note,'') not in ('Готовые порции: paused','Готовые порции: preparing','Готовые порции: resume')
    and coalesce(new.note,'') not like 'Выдача со стойки: staff %'
    and not (coalesce(new.note,'') like 'Отмена выдачи: %' and exists (
      select 1 from public.cafe_counter_issues o where o.kind='staff' and o.location_id=new.location_id and new.note='Отмена выдачи: '||o.id))
    and coalesce(new.note,'') not like 'AI Управляющий:%' then
    insert into umma_private.owner_ready_cost(location_id,product_id,quantity,event_type)
      values(new.location_id,new.product_id,new.quantity,'valuation');
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.cafe_counter_issue(p_actor bigint, p_location uuid, p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  meal_owner boolean := false;
  access_role text;
  user_role text;
  can_pay boolean;
  manager boolean;
  kitchen boolean;
  desk boolean;
  operation public.cafe_counter_issues%rowtype;
  line public.cafe_counter_issue_items%rowtype;
  stock public.inventory%rowtype;
  stock_factor numeric;
  balance public.stock_balances%rowtype;
  product public.products%rowtype;
  linked_order public.cafe_orders%rowtype;
  record_id uuid;
  linked_order_id uuid;
  reason text := p_data->>'kind';
  destination_value text := nullif(p_data->>'destination','');
  person text := nullif(btrim(p_data->>'recipient'),'');
  staff_recipient bigint;
  comment text := nullif(btrim(p_data->>'note'),'');
  method text := p_data->>'method';
  payment_ref text := nullif(btrim(p_data->>'reference'),'');
  when_ready boolean := coalesce((p_data->>'prepare')::boolean,false);
  reserve_qty integer;
  amount_due bigint;
  report_day date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  start_at timestamptz;
  end_at timestamptz;
  last_day date;
  result jsonb;
  row_data record;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Доступ запрещён'; end if;
  select u.role into user_role from public.telegram_users u
    where u.telegram_id=p_actor and u.is_active;
  if user_role is null or not exists (
    select 1 from public.locations l where l.id=p_location and l.is_active and l.location_type in ('cafe','restaurant')
  ) then raise exception 'Кафе недоступно'; end if;
  select s.staff_role,s.can_accept_payments into access_role,can_pay
    from public.cafe_staff s where s.telegram_id=p_actor and s.location_id=p_location and s.is_active;
  manager := user_role='super_admin' or coalesce(access_role='manager',false);
  kitchen := manager or coalesce(access_role='kitchen',false);
  desk := manager or coalesce(access_role='cashier' or (access_role='kitchen' and can_pay),false);
  if not (desk or kitchen) then raise exception 'Доступ запрещён'; end if;
  if length(person)>120 or length(comment)>300 or length(payment_ref)>120 then
    raise exception 'Сократите имя, комментарий или номер операции';
  end if;

  if p_action='create' and reason='meal_cost' then
    if user_role<>'super_admin' then raise exception 'Доступ запрещён'; end if;
    if coalesce(p_data->>'cost','') !~ '^[1-9][0-9]{0,8}$' then raise exception 'Укажите себестоимость одной порции в донгах'; end if;
    select * into product from public.products where id=(p_data->>'mealProduct')::uuid and product_type='cafe';
    if not found then raise exception 'Выберите блюдо'; end if;
    if p_data->>'issueId' is not null then
      perform 1 from public.cafe_counter_issues where id=(p_data->>'issueId')::uuid and location_id=p_location and kind='staff' and status='issued' for update;
      if not found then raise exception 'Проверьте выдачу'; end if;
      update public.cafe_counter_issue_items set meal_cost_vnd=(p_data->>'cost')::numeric,meal_cost_source='manual'
        where issue_id=(p_data->>'issueId')::uuid and product_id=product.id and meal_cost_vnd is null and coalesce(unit_cost_vnd,0)=0;
      if not found then raise exception 'Обновите журнал выдач'; end if;
    end if;
    insert into umma_private.meal_rates(location_id,product_id,actor_id,unit_cost,issue_id)
      values(p_location,product.id,p_actor,(p_data->>'cost')::numeric,(p_data->>'issueId')::uuid);
    return jsonb_build_object('saved',true);
  end if;
  if p_action='catalog' and desk then
    return jsonb_build_object(
      'manager',manager,'owner',user_role='super_admin',
      'products',coalesce((
        select jsonb_agg(jsonb_build_object('id',p.id,'label',
          p.name_ru || case when p.weight_value > 0 and p.weight_unit in ('ml','l')
            then ' · ' || trim_scale(p.weight_value)::text || case p.weight_unit when 'ml' then ' мл' else ' л' end
            else '' end,
          'rate',case when user_role='super_admin' then (select unit_cost from umma_private.meal_rates r where r.location_id=p_location and r.product_id=p.id order by r.id desc limit 1) end,
          'quantity',case when i.is_available and i.ready_stock_confirmed and i.ready_stock_state='ready'
            then floor(greatest(0,i.quantity-i.reserved_quantity)) else 0 end)
          order by p.name_ru,p.weight_unit,p.weight_value,p.id)
        from public.products p left join public.inventory i on i.location_id=p_location and i.product_id=p.id
        where p.product_type='cafe' and not p.catalog_preview
          and (p.is_active or i.quantity>i.reserved_quantity)
          and (not exists (select 1 from public.cafe_combos c where c.product_id=p.id)
            or i.quantity>i.reserved_quantity)
      ),'[]'::jsonb),
      'staff',coalesce((
        select jsonb_agg(jsonb_build_object('id',u.telegram_id::text,'owner',u.role='super_admin','name',
          coalesce(m.display_name,nullif(concat_ws(' ',u.first_name,u.last_name),''),u.username,'Сотрудник'))
          order by m.sort_order,u.first_name,u.last_name)
        from public.cafe_staff s join public.telegram_users u on u.telegram_id=s.telegram_id
        left join umma_private.cafe_meal_staff_names m on m.location_id=s.location_id and m.actor_id=s.telegram_id
        where s.location_id=p_location and s.is_active and u.is_active
          and (m.actor_id is not null or not exists (
            select 1 from umma_private.cafe_meal_staff_names names where names.location_id=s.location_id
          ))
      ),'[]'::jsonb));
  end if;

  if p_action in ('list','kitchenList') then
    if (p_action='list' and not desk) or (p_action='kitchenList' and not kitchen) then
      raise exception 'Доступ запрещён';
    end if;
    report_day:=coalesce((p_data->>'day')::date,report_day);
    start_at:=report_day::timestamp at time zone 'Asia/Ho_Chi_Minh';
    last_day:=coalesce((p_data->>'endDay')::date,report_day);
    if last_day<report_day or last_day-report_day>30 then raise exception 'Выберите период до 31 дня'; end if;
    end_at:=(last_day+1)::timestamp at time zone 'Asia/Ho_Chi_Minh';
    select coalesce(jsonb_agg(row order by active desc,created_at desc),'[]'::jsonb) into result
    from (
      select o.created_at,o.status in ('queued','cooking','ready') as active,
        jsonb_build_object(
          'id',o.id,'kind',o.kind,'destination',o.destination,'status',o.status,
          'stockBypassed',o.stock_bypassed,'ownerMeal',o.owner_meal,'canCost',user_role='super_admin' and p_action='list',
          'createdAt',o.created_at,'issuedAt',o.issued_at,
          'issuedInPeriod',o.issued_at>=start_at and o.issued_at<end_at,
          'paidInPeriod',coalesce(o.paid_at,c.paid_at)>=start_at and coalesce(o.paid_at,c.paid_at)<end_at,
          'canPay',desk and (manager or coalesce(can_pay,false)),
          'recipient',case when p_action='list' then o.recipient end,
          'note',o.note,
          'actor',case when p_action='list' then coalesce(nullif(concat_ws(' ',u.first_name,u.last_name),''),u.username) end,
          'cancelReason',case when p_action='list' then (
            select e.note from public.cafe_counter_issue_events e where e.issue_id=o.id and e.action='cancel'
            order by e.created_at desc limit 1
          ) end,
          'paidAt',coalesce(o.paid_at,case when c.payment_status='paid' then c.paid_at end),
          'method',coalesce(o.payment_method,c.payment_method),
          'orderPaid',c.payment_status='paid',
          'reference',case when p_action='list' then o.payment_reference end,
          'orderNumber',c.order_number,
          'amount',coalesce(o.payment_amount_vnd,c.total_vnd,lines.amount,0),
          'units',coalesce(lines.units,0),
          'cost',case when manager and p_action='list' then lines.cost end,
          'unknownCost',case when manager and p_action='list' then lines.unknown_cost end,
          'items',coalesce(lines.items,'[]'::jsonb)
        ) row
      from public.cafe_counter_issues o
      left join public.cafe_orders c on c.id=o.order_id
      left join public.telegram_users u on u.telegram_id=o.actor_id
      left join lateral (
        select sum(i.quantity*i.unit_price_vnd::bigint) amount,sum(i.quantity) units,
          sum(i.quantity*v.cost) cost,coalesce(sum(i.quantity) filter(where v.cost is null),0) unknown_cost,
          jsonb_agg(jsonb_build_object('label',i.label,'quantity',i.quantity,'productId',i.product_id,
            'menu',i.quantity*i.unit_price_vnd::bigint,'source',case when manager and p_action='list' then i.meal_cost_source end,
            'cost',case when manager and p_action='list' then i.quantity*v.cost end) order by i.label) items
        from public.cafe_counter_issue_items i
        cross join lateral (select case when o.kind='staff' then coalesce(i.meal_cost_vnd,nullif(i.unit_cost_vnd,0)) else i.unit_cost_vnd end cost) v
        where i.issue_id=o.id
      ) lines on true
      where o.location_id=p_location
        and ((p_action='kitchenList' and o.status in ('queued','cooking','ready'))
          or (p_action='list' and (
            (o.created_at>=start_at and o.created_at<end_at)
            or (o.issued_at>=start_at and o.issued_at<end_at)
            or (coalesce(o.paid_at,c.paid_at)>=start_at and coalesce(o.paid_at,c.paid_at)<end_at)
            or o.status in ('queued','cooking','ready')
            or (o.kind='credit' and o.status='issued' and o.paid_at is null)
          )))
    ) listing;
    return jsonb_build_object('operations',result,'manager',manager,'day',report_day);
  end if;

  if p_action='payer' and desk then
    if person is null then raise exception 'Укажите, кто оплачивает заказ'; end if;
    linked_order_id := (p_data->>'orderId')::uuid;
    select * into linked_order from public.cafe_orders where id=linked_order_id
      and location_id=p_location and source_module='cafe' and status<>'cancelled'
      and payment_status in ('pending','paid') for update;
    if not found then raise exception 'Заказ недоступен'; end if;
    select * into operation from public.cafe_counter_issues where order_id=linked_order.id;
    if found then
      if operation.recipient=person then return jsonb_build_object('id',operation.id); end if;
      if linked_order.payment_status='paid' and not manager then
        raise exception 'В оплаченном заказе плательщика может изменить менеджер';
      end if;
      update public.cafe_counter_issues set recipient=person where id=operation.id;
    else
      insert into public.cafe_counter_issues (id,location_id,actor_id,kind,recipient,order_id,status)
        values(gen_random_uuid(),p_location,p_actor,'payer',person,linked_order.id,'issued') returning * into operation;
    end if;
    insert into public.cafe_counter_issue_events (issue_id,actor_id,action,note)
      values(operation.id,p_actor,'payer',person);
    return jsonb_build_object('id',operation.id);
  end if;

  record_id := (p_data->>'id')::uuid;
  if record_id is null then raise exception 'Операция недоступна'; end if;

  if p_action='create' and desk then
    if reason is null or reason not in ('staff','sadaqa','gift','waste','family','credit') then
      raise exception 'Выберите причину выдачи';
    end if;
    if reason='credit' and not manager then raise exception 'Записать на счёт может менеджер'; end if;
    if reason in ('gift','waste') and comment is null then raise exception 'Укажите причину'; end if;
    if reason='credit' and person is null then raise exception 'Укажите, на чей счёт записать выдачу'; end if;
    if reason='family' and (destination_value is null or destination_value not in ('cafe','school','home')) then
      raise exception 'Выберите «В кафе», «В школу» или «Домой»';
    end if;
    if reason='staff' then
      staff_recipient := (p_data->>'staffId')::bigint;
      select coalesce(m.display_name,nullif(concat_ws(' ',u.first_name,u.last_name),''),u.username,'Сотрудник')
         ,u.role='super_admin' into person,meal_owner from public.cafe_staff s join public.telegram_users u on u.telegram_id=s.telegram_id
        left join umma_private.cafe_meal_staff_names m on m.location_id=s.location_id and m.actor_id=s.telegram_id
        where s.location_id=p_location and s.telegram_id=staff_recipient and s.is_active and u.is_active
          and (m.actor_id is not null or not exists (
            select 1 from umma_private.cafe_meal_staff_names names where names.location_id=s.location_id
          ));
      if not found then raise exception 'Выберите сотрудника'; end if;
    end if;
    if reason not in ('staff','credit') then person:=null; end if;
    if reason<>'family' then destination_value:=null; end if;
    if reason='waste' then when_ready:=false; end if;
    if jsonb_typeof(p_data->'items') is distinct from 'array' then raise exception 'Добавьте блюда'; end if;
    if jsonb_array_length(p_data->'items') not between 1 and 100 then raise exception 'Добавьте от 1 до 100 строк'; end if;
    if exists (
      select 1 from jsonb_to_recordset(p_data->'items') as i("productId" uuid, quantity integer)
      where i."productId" is null or i.quantity is null or i.quantity not between 1 and 999
    ) then raise exception 'Проверьте количество блюд'; end if;

    insert into public.cafe_counter_issues (id,location_id,actor_id,kind,destination,recipient,recipient_actor_id,note,status,issued_at,request_payload,stock_bypassed,owner_meal)
      values(record_id,p_location,p_actor,reason,destination_value,person,staff_recipient,comment,
        case when when_ready then 'queued' else 'issued' end,case when not when_ready then now() end,p_data,
        false,meal_owner)
      on conflict (id) do nothing returning * into operation;
    if not found then
      if exists(select 1 from public.cafe_counter_issues where id=record_id and location_id=p_location and actor_id=p_actor and request_payload=p_data) then
        return jsonb_build_object('id',record_id,'replayed',true);
      end if;
      raise exception 'Операция недоступна';
    end if;

    for row_data in
      select i."productId" as product_id, sum(i.quantity)::integer as quantity
      from jsonb_to_recordset(p_data->'items') as i("productId" uuid, quantity integer) group by 1 order by 1
    loop
      select * into product from public.products where id=row_data.product_id
        and product_type='cafe' and not catalog_preview;
      if not found or row_data.quantity>999 then raise exception 'Блюдо или количество недоступно'; end if;
      if operation.stock_bypassed then
        insert into public.cafe_counter_issue_items(issue_id,product_id,label,quantity,reserved,unit_price_vnd)
          values(record_id,product.id,product.name_ru,row_data.quantity,0,coalesce(product.price_vnd,0));
        continue;
      end if;
      select * into stock from public.inventory where location_id=p_location and product_id=umma_private.cafe_stock_product(product.id) for update;
      if not found then raise exception 'Сначала внесите остаток для блюда «%»',product.name_ru; end if;
      stock_factor:=umma_private.cafe_stock_factor(product.id);
      reserve_qty:=least(row_data.quantity,floor(greatest(0,stock.quantity-stock.reserved_quantity)/stock_factor)::int);
      if reason<>'waste' and not (stock.is_available and stock.ready_stock_confirmed and stock.ready_stock_state='ready') then
        reserve_qty:=0;
      end if;
      if (not when_ready or not product.is_active) and reserve_qty<row_data.quantity then
        if not product.is_active then
          raise exception '«%»: доступно % порций. Можно выдать только имеющийся остаток',product.name_ru,reserve_qty;
        end if;
        raise exception '«%»: доступно % порций. Проверьте остаток или отправьте блюдо на кухню',product.name_ru,reserve_qty;
      end if;
      if reason in ('credit','staff') and coalesce(CASE WHEN stock.product_id=product.id THEN stock.price_vnd END,product.price_vnd,0)<=0 then
        raise exception 'Для блюда «%» укажите цену',product.name_ru;
      end if;
      insert into public.cafe_counter_issue_items(issue_id,product_id,label,quantity,reserved,unit_price_vnd)
        values(record_id,product.id,product.name_ru,row_data.quantity,reserve_qty,coalesce(CASE WHEN stock.product_id=product.id THEN stock.price_vnd END,product.price_vnd,0));
      if reserve_qty>0 then
        update public.inventory set reserved_quantity=reserved_quantity+reserve_qty*stock_factor,updated_at=now() where id=stock.id;
        if when_ready then
          insert into public.cafe_inventory_movements(location_id,product_id,actor_telegram_id,movement_type,quantity,note)
            values(p_location,product.id,p_actor,'reserved',reserve_qty,'Выдача со стойки: '||record_id);
        end if;
      end if;
    end loop;
    if not when_ready then p_action:='consume'; end if;
  else
    select * into operation from public.cafe_counter_issues
      where id=record_id and location_id=p_location and kind<>'payer' for update;
    if not found then raise exception 'Операция недоступна'; end if;
    if p_action='start' and kitchen and operation.status='queued' then
      update public.cafe_counter_issues set status='cooking' where id=record_id;
    elsif p_action='ready' and kitchen and operation.status='cooking' then
      for line in select * from public.cafe_counter_issue_items where issue_id=record_id and not operation.stock_bypassed
      order by umma_private.cafe_stock_product(product_id), product_id loop
      stock_factor:=umma_private.cafe_stock_factor(line.product_id);
        reserve_qty:=line.quantity-line.reserved;
        if reserve_qty>0 then
          update public.inventory set reserved_quantity=reserved_quantity+reserve_qty*stock_factor,updated_at=now()
            where location_id=p_location and product_id=umma_private.cafe_stock_product(line.product_id) and is_available and ready_stock_confirmed
              and ready_stock_state='ready' and quantity-reserved_quantity>=reserve_qty*stock_factor;
          if not found then raise exception 'Внесите % готовых порций «%» в разделе «Порции» и повторите',reserve_qty,line.label; end if;
          update public.cafe_counter_issue_items set reserved=quantity where issue_id=record_id and product_id=line.product_id;
          insert into public.cafe_inventory_movements(location_id,product_id,actor_telegram_id,movement_type,quantity,note)
            values(p_location,line.product_id,p_actor,'reserved',reserve_qty,'Выдача со стойки: '||record_id);
        end if;
      end loop;
      update public.cafe_counter_issues set status='ready' where id=record_id;
    elsif p_action='issue' and desk and operation.status='ready' then
      update public.cafe_counter_issues set status='issued',issued_at=now() where id=record_id;
      p_action:='consume';
    elsif p_action='issue' and desk and operation.status='issued' then
      return jsonb_build_object('id',record_id,'replayed',true);
    elsif p_action='cancel' and manager and operation.status='cancelled' then
      return jsonb_build_object('id',record_id,'replayed',true);
    elsif p_action='cancel' and manager then
      if comment is null then raise exception 'Укажите причину отмены'; end if;
      if operation.paid_at is not null then raise exception 'Оплаченную запись может корректировать касса с возвратом'; end if;
      if operation.status='issued' and not operation.stock_bypassed and p_data->>'restore' is distinct from 'true' then
        raise exception 'Подтвердите возврат блюда в остаток';
      end if;
      for line in select * from public.cafe_counter_issue_items where issue_id=record_id and not operation.stock_bypassed
      order by umma_private.cafe_stock_product(product_id), product_id loop
      stock_factor:=umma_private.cafe_stock_factor(line.product_id);
        if operation.status='issued' then
          update public.inventory set quantity=quantity+line.quantity*stock_factor,updated_at=now()
            where location_id=p_location and product_id=umma_private.cafe_stock_product(line.product_id);
          if not found then raise exception 'Остаток недоступен'; end if;
          if line.unit_cost_vnd is not null then
            select sb.* into balance from public.stock_balances sb join public.stock_items si on si.id=sb.stock_item_id
              where sb.location_id=p_location and si.linked_product_id=umma_private.cafe_stock_product(line.product_id) for update of sb;
            if not found then raise exception 'Остаток учёта недоступен'; end if;
            update public.stock_balances set quantity_on_hand=quantity_on_hand+line.quantity*stock_factor,
              average_unit_cost_vnd=(quantity_on_hand*average_unit_cost_vnd+line.quantity*line.unit_cost_vnd)
                /(quantity_on_hand+line.quantity*stock_factor),updated_at=now() where id=balance.id;
            insert into public.stock_movements(location_id,stock_item_id,movement_type,quantity_delta,unit_cost_vnd,source_type,source_id,actor_telegram_id,note)
              values(p_location,balance.stock_item_id,'adjustment_in',line.quantity*stock_factor,line.unit_cost_vnd/stock_factor,'manual_adjustment',record_id,p_actor,comment);
          end if;
          insert into public.cafe_inventory_movements(location_id,product_id,actor_telegram_id,movement_type,quantity,note)
            values(p_location,line.product_id,p_actor,'adjustment',line.quantity,'Отмена выдачи: '||record_id);
        elsif line.reserved>0 then
          update public.inventory set reserved_quantity=reserved_quantity-line.reserved*stock_factor,updated_at=now()
            where location_id=p_location and product_id=umma_private.cafe_stock_product(line.product_id) and reserved_quantity>=line.reserved*stock_factor;
          if not found then raise exception 'Резерв блюда изменился'; end if;
          insert into public.cafe_inventory_movements(location_id,product_id,actor_telegram_id,movement_type,quantity,note)
            values(p_location,line.product_id,p_actor,'released',line.reserved,'Отмена выдачи: '||record_id);
        end if;
      end loop;
      update public.cafe_counter_issue_items set reserved=0 where issue_id=record_id;
      update public.cafe_counter_issues set status='cancelled' where id=record_id;
    elsif p_action='pay' and desk and (manager or coalesce(can_pay,false)) and operation.kind='credit' and operation.status='issued' then
      if operation.paid_at is not null then return jsonb_build_object('id',record_id,'replayed',true); end if;
      if method is null or method not in ('cash','qr','bank_transfer') or (method<>'cash' and payment_ref is null) then
        raise exception 'Выберите способ оплаты и укажите номер перевода';
      end if;
      select sum(quantity*unit_price_vnd::bigint) into amount_due from public.cafe_counter_issue_items where issue_id=record_id;
      if amount_due<=0 or (p_data->>'amount')::bigint is distinct from amount_due then
        raise exception 'Подтвердите полную сумму оплаты';
      end if;
      if method='cash' then
        perform 1 from public.cafe_staff_shifts
          where location_id=p_location and staff_telegram_id=p_actor and shift_status='open' for update;
      end if;
      update public.cafe_counter_issues set paid_at=now(),paid_by=p_actor,payment_method=method,
        payment_reference=case when method<>'cash' then payment_ref end,payment_amount_vnd=amount_due where id=record_id;
    else
      raise exception 'Действие недоступно. Обновите журнал';
    end if;
  end if;

  if p_action='consume' then
    for line in select * from public.cafe_counter_issue_items where issue_id=record_id and not operation.stock_bypassed
      order by umma_private.cafe_stock_product(product_id), product_id loop
      stock_factor:=umma_private.cafe_stock_factor(line.product_id);
      update public.inventory set quantity=quantity-line.quantity*stock_factor,reserved_quantity=reserved_quantity-line.quantity*stock_factor,updated_at=now()
        where location_id=p_location and product_id=umma_private.cafe_stock_product(line.product_id) and line.reserved=line.quantity
          and quantity>=line.quantity*stock_factor and reserved_quantity>=line.quantity*stock_factor;
      if not found then raise exception 'Резерв блюда «%» изменился',line.label; end if;
      select sb.* into balance from public.stock_balances sb join public.stock_items si on si.id=sb.stock_item_id
        where si.linked_product_id=umma_private.cafe_stock_product(line.product_id) and si.is_active and sb.location_id=p_location for update of sb;
      if found then
        if balance.quantity_on_hand-balance.quantity_reserved<line.quantity*stock_factor then
          raise exception 'Проверьте складской остаток «%»',line.label;
        end if;
        update public.stock_balances set quantity_on_hand=quantity_on_hand-line.quantity*stock_factor,updated_at=now() where id=balance.id;
        update public.cafe_counter_issue_items set unit_cost_vnd=balance.average_unit_cost_vnd*stock_factor
          where issue_id=record_id and product_id=line.product_id;
        insert into public.stock_movements(location_id,stock_item_id,movement_type,quantity_delta,unit_cost_vnd,source_type,source_id,actor_telegram_id,note)
          values(p_location,balance.stock_item_id,
            case operation.kind when 'waste' then 'waste_out' when 'credit' then 'sale_out' else 'adjustment_out' end,
            -line.quantity*stock_factor,balance.average_unit_cost_vnd,'manual_adjustment',record_id,p_actor,operation.kind);
      end if;
      if operation.kind='staff' then
        update public.cafe_counter_issue_items i set
          meal_cost_vnd=coalesce(nullif(i.unit_cost_vnd,0),v.ready,v.rate),
          meal_cost_source=case when i.unit_cost_vnd>0 then 'stock' when v.ready>0 then 'ready' when v.rate>0 then 'manual' end
        from (select nullif(umma_private.owner_ready_cost_current(p_location,umma_private.cafe_stock_product(line.product_id)),0)*stock_factor ready,
          (select r.unit_cost from umma_private.meal_rates r where r.location_id=p_location and r.product_id=line.product_id order by r.id desc limit 1) rate) v
        where i.issue_id=record_id and i.product_id=line.product_id;
      end if;
      update public.cafe_counter_issue_items set reserved=0 where issue_id=record_id and product_id=line.product_id;
      insert into public.cafe_inventory_movements(location_id,product_id,actor_telegram_id,movement_type,quantity,note)
        values(p_location,line.product_id,p_actor,'adjustment',line.quantity,'Выдача со стойки: '||operation.kind||' '||record_id);
    end loop;
  end if;
  insert into public.cafe_counter_issue_events (issue_id,actor_id,action,note)
    values(record_id,p_actor,p_action,comment);
  return jsonb_build_object('id',record_id);
end;
$function$;