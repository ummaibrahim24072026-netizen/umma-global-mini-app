-- Ownership is a dated relationship, not a mutable outlet flag.
-- Private planning metadata only; does not activate locations or reclassify historical sales.
alter table umma_private.erp_network_outlets
  add column node_kind text not null default 'outlet'
  check(node_kind in ('outlet','central_kitchen','warehouse','mixed')),
  add column operator_revision bigint not null default 0 check(operator_revision>=0);
create table umma_private.erp_legal_operators(
  id uuid primary key default gen_random_uuid(),
  legal_name text not null check(length(trim(legal_name)) between 1 and 250),
  jurisdiction text not null check(jurisdiction ~ '^[A-Z]{2}$'),
  accounting_currency text not null check(accounting_currency ~ '^[A-Z]{3}$'),
  registration_ref text,
  b2b_organization_id uuid unique references public.b2b_organizations(id) on delete restrict,
  created_at timestamptz not null default now(),
  check(registration_ref is null or length(trim(registration_ref)) between 1 and 200)
);
create table umma_private.erp_outlet_operator_periods(
  id uuid primary key default gen_random_uuid(),
  outlet_code text not null references umma_private.erp_network_outlets(code) on delete restrict,
  operator_id uuid not null references umma_private.erp_legal_operators(id) on delete restrict,
  operating_model text not null check(operating_model in ('owned','franchise')),
  franchise_agreement_ref text,
  effective_from timestamptz not null,
  effective_until timestamptz,
  opening_handover_ref text,
  closing_handover_ref text,
  recorded_by bigint not null references public.telegram_users(telegram_id) on delete restrict,
  recorded_at timestamptz not null default now(),
  check(isfinite(effective_from) and (effective_until is null or (isfinite(effective_until) and effective_until>effective_from))),
  check((operating_model='owned' and franchise_agreement_ref is null) or (operating_model='franchise' and length(trim(coalesce(franchise_agreement_ref,''))) between 1 and 200)),
  check((effective_until is null and closing_handover_ref is null) or (effective_until is not null and length(trim(coalesce(closing_handover_ref,''))) between 1 and 200)),
  check(opening_handover_ref is null or length(trim(opening_handover_ref)) between 1 and 200)
);
create unique index erp_outlet_one_open_operator_idx on umma_private.erp_outlet_operator_periods(outlet_code) where effective_until is null;
create index erp_outlet_operator_history_idx on umma_private.erp_outlet_operator_periods(outlet_code,effective_from desc);
create index erp_operator_locations_idx on umma_private.erp_outlet_operator_periods(operator_id);
alter table umma_private.erp_legal_operators enable row level security;
alter table umma_private.erp_outlet_operator_periods enable row level security;
revoke all on umma_private.erp_legal_operators,umma_private.erp_outlet_operator_periods from public,anon,authenticated,service_role;

create function umma_private.erp_guard_operator_period()
returns trigger language plpgsql set search_path=pg_catalog
as $$
begin
  if tg_op='DELETE' then raise exception 'Operator history cannot be deleted' using errcode='22023'; end if;
  if tg_op='UPDATE' then
    if old.effective_until is not null or new.effective_until is null
      or (to_jsonb(new)-array['effective_until','closing_handover_ref']) is distinct from (to_jsonb(old)-array['effective_until','closing_handover_ref']) then
      raise exception 'Historical operator assignment cannot be rewritten' using errcode='22023';
    end if;
  end if;
  -- Serialize all assignments for a node without adding a database extension.
  update umma_private.erp_network_outlets set operator_revision=operator_revision+1 where code=new.outlet_code;
  if not found then raise exception 'Outlet not found' using errcode='22023'; end if;
  if exists(select 1 from umma_private.erp_outlet_operator_periods p where p.outlet_code=new.outlet_code and p.id<>new.id
    and tstzrange(p.effective_from,p.effective_until,'[)') && tstzrange(new.effective_from,new.effective_until,'[)')) then
    raise exception 'Operator assignment periods overlap' using errcode='22023';
  end if;
  if tg_op='INSERT' and exists(select 1 from umma_private.erp_outlet_operator_periods p where p.outlet_code=new.outlet_code)
    and not exists(select 1 from umma_private.erp_outlet_operator_periods p where p.outlet_code=new.outlet_code
      and p.effective_until=new.effective_from and p.closing_handover_ref=new.opening_handover_ref) then
    raise exception 'A subsequent operator requires a matched closing/opening handover reference' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function umma_private.erp_guard_operator_period() from public,anon,authenticated,service_role;
create trigger erp_operator_period_guard before insert or update or delete on umma_private.erp_outlet_operator_periods
for each row execute function umma_private.erp_guard_operator_period();

create function umma_private.erp_outlet_ownership(p_actor bigint)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog
as $$
declare result jsonb;
begin
  if p_actor is null or not exists(select 1 from public.telegram_users u where u.telegram_id=p_actor and u.is_active and u.role='super_admin') then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code',n.code,'display_name',n.display_name,'node_kind',n.node_kind,'status',n.status,
    'operating_model',coalesce(p.operating_model,'unassigned'),'legal_operator',o.legal_name,'accounting_currency',o.accounting_currency,
    'effective_from',p.effective_from) order by n.code),'[]'::jsonb) into result
  from umma_private.erp_network_outlets n
  left join umma_private.erp_outlet_operator_periods p on p.outlet_code=n.code and p.effective_from<=statement_timestamp()
    and (p.effective_until is null or p.effective_until>statement_timestamp())
  left join umma_private.erp_legal_operators o on o.id=p.operator_id;
  return result;
end;
$$;
revoke all on function umma_private.erp_outlet_ownership(bigint) from public,anon,authenticated,service_role;
grant execute on function umma_private.erp_outlet_ownership(bigint) to service_role;
create function public.erp_outlet_ownership(p_actor bigint)
returns jsonb language sql stable security invoker set search_path=pg_catalog
as $$ select umma_private.erp_outlet_ownership(p_actor) $$;
revoke all on function public.erp_outlet_ownership(bigint) from public,anon,authenticated,service_role;
grant execute on function public.erp_outlet_ownership(bigint) to service_role;
comment on function public.erp_outlet_ownership(bigint) is 'Read-only owner view of current legally assigned operator per permanent network node. No financial posting or transfer authorization.';
