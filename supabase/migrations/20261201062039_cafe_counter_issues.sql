create table public.cafe_counter_issues (
  id uuid primary key,
  location_id uuid not null references public.locations(id),
  actor_id bigint not null references public.telegram_users(telegram_id),
  kind text not null check (kind in ('staff','sadaqa','gift','waste','family','credit','payer')),
  destination text check (destination in ('cafe','school','home')),
  recipient text,
  recipient_actor_id bigint references public.telegram_users(telegram_id),
  note text,
  order_id uuid unique references public.cafe_orders(id) on delete cascade,
  status text not null check (status in ('queued','cooking','ready','issued','cancelled')),
  created_at timestamptz not null default now(),
  issued_at timestamptz,
  paid_at timestamptz,
  paid_by bigint references public.telegram_users(telegram_id),
  payment_method text check (payment_method in ('cash','qr','bank_transfer')),
  payment_reference text,
  payment_amount_vnd bigint,
  request_payload jsonb,
  check ((kind = 'payer') = (order_id is not null)),
  check ((kind = 'family') = (destination is not null)),
  check ((kind = 'staff') = (recipient_actor_id is not null))
);
create index cafe_counter_issues_location_created on public.cafe_counter_issues(location_id, created_at desc);
create index cafe_counter_issues_unsettled on public.cafe_counter_issues(location_id, status)
  where (kind = 'credit' and paid_at is null) or status in ('queued','cooking','ready');

create table public.cafe_counter_issue_items (
  issue_id uuid not null references public.cafe_counter_issues(id) on delete cascade,
  product_id uuid not null references public.products(id),
  label text not null,
  quantity integer not null check (quantity between 1 and 999),
  reserved integer not null default 0 check (reserved between 0 and quantity),
  unit_price_vnd integer not null check (unit_price_vnd >= 0),
  unit_cost_vnd numeric check (unit_cost_vnd >= 0),
  primary key(issue_id,product_id)
);

create table public.cafe_counter_issue_events (
  issue_id uuid not null references public.cafe_counter_issues(id) on delete cascade,
  actor_id bigint not null references public.telegram_users(telegram_id),
  action text not null,
  note text,
  created_at timestamptz not null default now()
);

alter table public.cafe_counter_issues enable row level security;
alter table public.cafe_counter_issue_items enable row level security;
alter table public.cafe_counter_issue_events enable row level security;
revoke all on public.cafe_counter_issues, public.cafe_counter_issue_items, public.cafe_counter_issue_events from public, anon, authenticated;
grant select, insert, update on public.cafe_counter_issues, public.cafe_counter_issue_items, public.cafe_counter_issue_events to service_role;

create function public.cafe_counter_issue(p_actor bigint, p_location uuid, p_action text, p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public as $body$
declare
  access_role text;
  user_role text;
  can_pay boolean;
  manager boolean;
  kitchen boolean;
  desk boolean;
  operation public.cafe_counter_issues%rowtype;
  line public.cafe_counter_issue_items%rowtype;
  stock public.inventory%rowtype;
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

  if p_action='catalog' and desk then
    return jsonb_build_object(
      'manager',manager,
      'products',coalesce((
        select jsonb_agg(jsonb_build_object('id',p.id,'label',p.name_ru,'quantity',
          floor(greatest(0,coalesce(i.quantity-i.reserved_quantity,0)))) order by p.name_ru)
        from public.products p left join public.inventory i on i.location_id=p_location and i.product_id=p.id
        where p.product_type='cafe' and not p.catalog_preview
          and (p.is_active or i.quantity>i.reserved_quantity)
          and (not exists (select 1 from public.cafe_combos c where c.product_id=p.id)
            or i.quantity>i.reserved_quantity)
      ),'[]'::jsonb),
      'staff',coalesce((
        select jsonb_agg(jsonb_build_object('id',u.telegram_id::text,'name',
          coalesce(nullif(concat_ws(' ',u.first_name,u.last_name),''),u.username,'Сотрудник')) order by u.first_name,u.last_name)
        from public.cafe_staff s join public.telegram_users u on u.telegram_id=s.telegram_id
        where s.location_id=p_location and s.is_active and u.is_active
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
          sum(i.quantity*i.unit_cost_vnd) cost,coalesce(sum(i.quantity) filter(where i.unit_cost_vnd is null),0) unknown_cost,
          jsonb_agg(jsonb_build_object('label',i.label,'quantity',i.quantity) order by i.label) items
        from public.cafe_counter_issue_items i where i.issue_id=o.id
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
      select coalesce(nullif(concat_ws(' ',u.first_name,u.last_name),''),u.username,'Сотрудник')
        into person from public.cafe_staff s join public.telegram_users u on u.telegram_id=s.telegram_id
        where s.location_id=p_location and s.telegram_id=staff_recipient and s.is_active and u.is_active;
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

    insert into public.cafe_counter_issues (id,location_id,actor_id,kind,destination,recipient,recipient_actor_id,note,status,issued_at,request_payload)
      values(record_id,p_location,p_actor,reason,destination_value,person,staff_recipient,comment,
        case when when_ready then 'queued' else 'issued' end,case when not when_ready then now() end,p_data)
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
        and product_type='cafe' and not catalog_preview and (is_active or reason='waste');
      if not found or row_data.quantity>999 then raise exception 'Блюдо или количество недоступно'; end if;
      select * into stock from public.inventory where location_id=p_location and product_id=product.id for update;
      if not found then raise exception 'Сначала внесите остаток для блюда «%»',product.name_ru; end if;
      reserve_qty:=least(row_data.quantity,floor(greatest(0,stock.quantity-stock.reserved_quantity))::int);
      if reason<>'waste' and not (stock.is_available and stock.ready_stock_confirmed and stock.ready_stock_state='ready') then
        reserve_qty:=0;
      end if;
      if not when_ready and reserve_qty<row_data.quantity then
        raise exception '«%»: доступно % порций. Проверьте остаток или отправьте блюдо на кухню',product.name_ru,reserve_qty;
      end if;
      if reason='credit' and coalesce(stock.price_vnd,product.price_vnd,0)<=0 then
        raise exception 'Для блюда «%» укажите цену',product.name_ru;
      end if;
      insert into public.cafe_counter_issue_items(issue_id,product_id,label,quantity,reserved,unit_price_vnd)
        values(record_id,product.id,product.name_ru,row_data.quantity,reserve_qty,coalesce(stock.price_vnd,product.price_vnd,0));
      if reserve_qty>0 then
        update public.inventory set reserved_quantity=reserved_quantity+reserve_qty,updated_at=now() where id=stock.id;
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
      for line in select * from public.cafe_counter_issue_items where issue_id=record_id order by product_id loop
        reserve_qty:=line.quantity-line.reserved;
        if reserve_qty>0 then
          update public.inventory set reserved_quantity=reserved_quantity+reserve_qty,updated_at=now()
            where location_id=p_location and product_id=line.product_id and is_available and ready_stock_confirmed
              and ready_stock_state='ready' and quantity-reserved_quantity>=reserve_qty;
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
      if operation.status='issued' and p_data->>'restore' is distinct from 'true' then
        raise exception 'Подтвердите возврат блюда в остаток';
      end if;
      for line in select * from public.cafe_counter_issue_items where issue_id=record_id order by product_id loop
        if operation.status='issued' then
          update public.inventory set quantity=quantity+line.quantity,updated_at=now()
            where location_id=p_location and product_id=line.product_id;
          if not found then raise exception 'Остаток недоступен'; end if;
          if line.unit_cost_vnd is not null then
            select sb.* into balance from public.stock_balances sb join public.stock_items si on si.id=sb.stock_item_id
              where sb.location_id=p_location and si.linked_product_id=line.product_id for update of sb;
            if not found then raise exception 'Остаток учёта недоступен'; end if;
            update public.stock_balances set quantity_on_hand=quantity_on_hand+line.quantity,
              average_unit_cost_vnd=(quantity_on_hand*average_unit_cost_vnd+line.quantity*line.unit_cost_vnd)
                /(quantity_on_hand+line.quantity),updated_at=now() where id=balance.id;
            insert into public.stock_movements(location_id,stock_item_id,movement_type,quantity_delta,unit_cost_vnd,source_type,source_id,actor_telegram_id,note)
              values(p_location,balance.stock_item_id,'adjustment_in',line.quantity,line.unit_cost_vnd,'manual_adjustment',record_id,p_actor,comment);
          end if;
          insert into public.cafe_inventory_movements(location_id,product_id,actor_telegram_id,movement_type,quantity,note)
            values(p_location,line.product_id,p_actor,'adjustment',line.quantity,'Отмена выдачи: '||record_id);
        elsif line.reserved>0 then
          update public.inventory set reserved_quantity=reserved_quantity-line.reserved,updated_at=now()
            where location_id=p_location and product_id=line.product_id and reserved_quantity>=line.reserved;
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
    for line in select * from public.cafe_counter_issue_items where issue_id=record_id order by product_id loop
      update public.inventory set quantity=quantity-line.quantity,reserved_quantity=reserved_quantity-line.quantity,updated_at=now()
        where location_id=p_location and product_id=line.product_id and line.reserved=line.quantity
          and quantity>=line.quantity and reserved_quantity>=line.quantity;
      if not found then raise exception 'Резерв блюда «%» изменился',line.label; end if;
      select sb.* into balance from public.stock_balances sb join public.stock_items si on si.id=sb.stock_item_id
        where si.linked_product_id=line.product_id and si.is_active and sb.location_id=p_location for update of sb;
      if found then
        if balance.quantity_on_hand-balance.quantity_reserved<line.quantity then
          raise exception 'Проверьте складской остаток «%»',line.label;
        end if;
        update public.stock_balances set quantity_on_hand=quantity_on_hand-line.quantity,updated_at=now() where id=balance.id;
        update public.cafe_counter_issue_items set unit_cost_vnd=balance.average_unit_cost_vnd
          where issue_id=record_id and product_id=line.product_id;
        insert into public.stock_movements(location_id,stock_item_id,movement_type,quantity_delta,unit_cost_vnd,source_type,source_id,actor_telegram_id,note)
          values(p_location,balance.stock_item_id,
            case operation.kind when 'waste' then 'waste_out' when 'credit' then 'sale_out' else 'adjustment_out' end,
            -line.quantity,balance.average_unit_cost_vnd,'manual_adjustment',record_id,p_actor,operation.kind);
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
$body$;
revoke all on function public.cafe_counter_issue(bigint,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.cafe_counter_issue(bigint,uuid,text,jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.close_cafe_staff_shift(p_shift_id uuid, p_actor_telegram_id bigint, p_counted_cash_vnd integer, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shift public.cafe_staff_shifts%rowtype;
  v_actor_role text;
  v_staff_role text;
  v_cash_sales integer := 0;
  v_handover_in integer := 0;
  v_handover_out integer := 0;
  v_expected integer;
  v_cash_refunds integer := 0;
begin
  if p_counted_cash_vnd is null or p_counted_cash_vnd < 0 then
    raise exception 'Фактическая сумма не может быть отрицательной';
  end if;

  select * into v_shift from public.cafe_staff_shifts where id = p_shift_id for update;
  if not found then raise exception 'Смена не найдена'; end if;
  if v_shift.shift_status <> 'open' then raise exception 'Смена уже закрыта'; end if;

  select role into v_actor_role from public.telegram_users
  where telegram_id = p_actor_telegram_id and is_active = true;
  if v_actor_role is null then raise exception 'Доступ запрещён'; end if;

  if p_actor_telegram_id <> v_shift.staff_telegram_id and v_actor_role <> 'super_admin' then
    select staff_role into v_staff_role from public.cafe_staff
    where location_id = v_shift.location_id and telegram_id = p_actor_telegram_id and is_active = true;
    if not found or v_staff_role not in ('manager','cashier') then raise exception 'Нет права закрыть чужую смену'; end if;
  end if;

  select coalesce(sum(amount_vnd),0)::integer into v_cash_sales
  from public.cafe_payment_receipts
  where location_id = v_shift.location_id
    and collected_by_telegram_id = v_shift.staff_telegram_id
    and payment_method = 'cash' and receipt_status = 'confirmed'
    and collected_at >= v_shift.opened_at and collected_at <= now();

  select v_cash_sales + coalesce(sum(payment_amount_vnd),0)::integer into v_cash_sales
  from public.cafe_counter_issues
  where location_id=v_shift.location_id and paid_by=v_shift.staff_telegram_id and payment_method='cash'
    and kind='credit' and paid_at between v_shift.opened_at and now();

  select coalesce(sum(amount_vnd),0)::integer into v_handover_out
  from public.cafe_cash_handovers
  where location_id = v_shift.location_id and from_telegram_id = v_shift.staff_telegram_id
    and handover_status = 'accepted'
    and accepted_at >= v_shift.opened_at and accepted_at <= now();

  select coalesce(sum(amount_vnd),0)::integer into v_handover_in
  from public.cafe_cash_handovers
  where location_id = v_shift.location_id and to_telegram_id = v_shift.staff_telegram_id
    and handover_status = 'accepted'
    and accepted_at >= v_shift.opened_at and accepted_at <= now();

  SELECT coalesce(sum(amount_vnd),0)::integer INTO v_cash_refunds FROM public.cafe_order_refunds
   WHERE cash_shift_id=v_shift.id AND refunded_at<=clock_timestamp();
  v_cash_refunds := v_cash_refunds + coalesce((SELECT sum(amount_vnd) FROM public.market_refunds WHERE cash_shift_id=v_shift.id AND created_at<=clock_timestamp()),0);
  v_expected := v_shift.opening_cash_vnd + v_cash_sales + v_handover_in - v_handover_out - v_cash_refunds;

  update public.cafe_staff_shifts
  set closed_at = now(), closed_by_telegram_id = p_actor_telegram_id,
      expected_cash_vnd = v_expected, counted_cash_vnd = p_counted_cash_vnd,
      variance_vnd = p_counted_cash_vnd - v_expected,
      shift_status = 'closed', close_note = nullif(left(coalesce(p_note,''),1000),'')
  where id = p_shift_id returning * into v_shift;

  return jsonb_build_object('ok',true,'shift',to_jsonb(v_shift));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_cafe_cash_summary(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
WITH payment_rows AS (
  SELECT amount_vnd,payment_method,collected_at FROM public.cafe_payment_receipts
  WHERE location_id=p_location_id AND receipt_status='confirmed'
  UNION ALL
  SELECT payment_amount_vnd,payment_method,paid_at FROM public.cafe_counter_issues
  WHERE location_id=p_location_id AND kind='credit' AND paid_at IS NOT NULL
), payments AS(SELECT coalesce(sum(amount_vnd),0) total,coalesce(sum(amount_vnd) FILTER(WHERE payment_method='cash'),0) cash FROM payment_rows WHERE collected_at>=now()-interval '24 hours' AND collected_at<=now()),
refund_rows AS(SELECT amount_vnd,payment_method,refunded_at FROM public.cafe_order_refunds WHERE location_id=p_location_id UNION ALL SELECT f.amount_vnd,f.payment_method,f.created_at FROM public.market_refunds f JOIN public.market_orders m ON m.order_id=f.order_id JOIN public.market_warehouses w ON w.id=m.warehouse_id WHERE w.location_id=p_location_id),
refunds AS(SELECT coalesce(sum(amount_vnd),0) total,coalesce(sum(amount_vnd) FILTER(WHERE payment_method='cash'),0) cash FROM refund_rows WHERE refunded_at>=now()-interval '24 hours' AND refunded_at<=now())
SELECT jsonb_build_object('total24hVnd',payments.total-refunds.total,'cash24hVnd',payments.cash-refunds.cash,'gross24hVnd',payments.total,'refund24hVnd',refunds.total,'pendingHandovers',(SELECT count(*) FROM public.cafe_cash_handovers WHERE location_id=p_location_id AND handover_status='pending')) FROM payments,refunds;
$function$;
