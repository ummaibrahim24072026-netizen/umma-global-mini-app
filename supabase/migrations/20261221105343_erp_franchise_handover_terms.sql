-- Franchise transfer planning. Append-only proposed terms, no legal transfer or invoice posting.
create table umma_private.erp_franchise_handover_drafts(
  id uuid primary key default gen_random_uuid(),
  node_code text not null references umma_private.erp_network_outlets(code) on delete restrict,
  status text not null default 'draft' check(status in ('draft','cancelled','reviewed')),
  revision integer not null default 0 check(revision>=0),
  created_by bigint not null references public.telegram_users(telegram_id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create unique index erp_franchise_handover_one_draft on umma_private.erp_franchise_handover_drafts(node_code) where status='draft';
create table umma_private.erp_franchise_term_versions(
  draft_id uuid not null references umma_private.erp_franchise_handover_drafts(id) on delete restrict,
  revision integer not null check(revision>0),
  proposed_operator_id uuid references umma_private.erp_legal_operators(id) on delete restrict,
  agreement_ref text check(length(agreement_ref) between 1 and 200),
  transfer_effective_at timestamptz check(isfinite(transfer_effective_at)),
  agreement_until timestamptz check(isfinite(agreement_until)),
  currency text check(currency ~ '^[A-Z]{3}$'),
  rent_amount numeric(18,4) check(rent_amount>=0 and rent_amount<=1000000000000),
  rent_period text check(rent_period in ('monthly','quarterly','yearly','one_time')),
  rent_recipient text check(length(rent_recipient) between 1 and 200),
  royalty_mode text check(royalty_mode in ('none','fixed','percent','hybrid')),
  royalty_fixed_amount numeric(18,4) check(royalty_fixed_amount>=0 and royalty_fixed_amount<=1000000000000),
  royalty_percent numeric(7,4) check(royalty_percent>=0 and royalty_percent<=100),
  royalty_basis text check(length(royalty_basis) between 1 and 500),
  royalty_period text check(royalty_period in ('weekly','monthly','quarterly','yearly')),
  entry_fee_amount numeric(18,4) check(entry_fee_amount>=0 and entry_fee_amount<=1000000000000),
  deposit_amount numeric(18,4) check(deposit_amount>=0 and deposit_amount<=1000000000000),
  deposit_holder text check(length(deposit_holder) between 1 and 200),
  deposit_purpose text check(length(deposit_purpose) between 1 and 500),
  deposit_refund_terms text check(length(deposit_refund_terms) between 1 and 1000),
  payment_terms text check(length(payment_terms) between 1 and 1000),
  supply_terms text check(length(supply_terms) between 1 and 1000),
  inventory_handover_ref text check(length(inventory_handover_ref) between 1 and 200),
  financial_settlement_ref text check(length(financial_settlement_ref) between 1 and 200),
  lease_handover_ref text check(length(lease_handover_ref) between 1 and 200),
  staff_access_ref text check(length(staff_access_ref) between 1 and 200),
  payment_account_ref text check(length(payment_account_ref) between 1 and 200),
  recorded_by bigint not null references public.telegram_users(telegram_id) on delete restrict,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(draft_id,revision),
  check(agreement_until is null or transfer_effective_at is null or agreement_until>transfer_effective_at),
  check(royalty_mode is distinct from 'none' or (coalesce(royalty_fixed_amount,0)=0 and coalesce(royalty_percent,0)=0)),
  check(royalty_mode is distinct from 'fixed' or coalesce(royalty_percent,0)=0),
  check(royalty_mode is distinct from 'percent' or coalesce(royalty_fixed_amount,0)=0)
);
alter table umma_private.erp_franchise_handover_drafts enable row level security;
alter table umma_private.erp_franchise_term_versions enable row level security;
revoke all on umma_private.erp_franchise_handover_drafts,umma_private.erp_franchise_term_versions from public,anon,authenticated,service_role;
create function umma_private.erp_franchise_terms_immutable()
returns trigger language plpgsql set search_path=pg_catalog
as $$ begin raise exception 'Franchise term history is immutable' using errcode='22023'; end; $$;
revoke all on function umma_private.erp_franchise_terms_immutable() from public,anon,authenticated,service_role;
create trigger erp_franchise_terms_immutable before update or delete on umma_private.erp_franchise_term_versions
for each row execute function umma_private.erp_franchise_terms_immutable();
create function umma_private.erp_franchise_draft_owner(p_actor bigint,p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog
as $$
declare d umma_private.erp_franchise_handover_drafts%rowtype; v umma_private.erp_franchise_term_versions%rowtype; terms jsonb; prior jsonb; missing text[];
begin
  if p_actor is null or not exists(select 1 from public.telegram_users where telegram_id=p_actor and is_active and role='super_admin') then
    raise exception 'Owner access required' using errcode='42501'; end if;
  if p_action not in ('prepare','read','save') or jsonb_typeof(p_payload) is distinct from 'object' or length(p_payload::text)>25000 then
    raise exception 'Invalid request' using errcode='22023'; end if;
  if p_action='prepare' then
    if not exists(select 1 from umma_private.erp_network_outlets where code=p_payload->>'node_code' and status<>'retired') then raise exception 'Node not found' using errcode='22023'; end if;
    insert into umma_private.erp_franchise_handover_drafts(node_code,created_by) values(p_payload->>'node_code',p_actor)
    on conflict(node_code) where status='draft' do nothing;
    select * into d from umma_private.erp_franchise_handover_drafts where node_code=p_payload->>'node_code' and status='draft';
  else
    select * into d from umma_private.erp_franchise_handover_drafts where id=(p_payload->>'draft_id')::uuid for update;
    if not found then raise exception 'Draft not found' using errcode='22023'; end if;
    if p_action='save' then
      if d.status<>'draft' or (p_payload->>'revision')::int is distinct from d.revision then raise exception 'Draft revision conflict' using errcode='40001'; end if;
      terms:=p_payload->'terms';
      if jsonb_typeof(terms) is distinct from 'object' or exists(select 1 from jsonb_object_keys(terms) k where k not in
       ('proposed_operator_id','agreement_ref','transfer_effective_at','agreement_until','currency','rent_amount','rent_period','rent_recipient','royalty_mode','royalty_fixed_amount','royalty_percent','royalty_basis','royalty_period','entry_fee_amount','deposit_amount','deposit_holder','deposit_purpose','deposit_refund_terms','payment_terms','supply_terms','inventory_handover_ref','financial_settlement_ref','lease_handover_ref','staff_access_ref','payment_account_ref')) then
        raise exception 'Unknown or invalid terms' using errcode='22023'; end if;
      -- Save as complete version merged with prior revision; omitted fields never erase prior terms.
      if d.revision>0 then
        select to_jsonb(t)-array['draft_id','revision','recorded_by','recorded_at'] into prior from umma_private.erp_franchise_term_versions t where t.draft_id=d.id and t.revision=d.revision;
      end if;
      terms:=coalesce(prior,'{}'::jsonb)||terms;
      -- Reject silently rounded numeric values before converting to typed columns.
      if exists(select 1 from jsonb_each(terms) t where t.key in ('rent_amount','royalty_fixed_amount','royalty_percent','entry_fee_amount','deposit_amount')
        and t.value<>'null'::jsonb and (jsonb_typeof(t.value)<>'number' or (t.value#>>'{}')::numeric<>round((t.value#>>'{}')::numeric,4))) then
        raise exception 'Invalid money or percentage precision' using errcode='22023'; end if;
      v:=jsonb_populate_record(null::umma_private.erp_franchise_term_versions,terms||jsonb_build_object('draft_id',d.id,'revision',d.revision+1,'recorded_by',p_actor,'recorded_at',clock_timestamp()));
      insert into umma_private.erp_franchise_term_versions select (v).*;
      update umma_private.erp_franchise_handover_drafts set revision=d.revision+1,updated_at=clock_timestamp() where id=d.id returning * into d;
    end if;
  end if;
  select * into v from umma_private.erp_franchise_term_versions where draft_id=d.id and revision=d.revision;
  terms:=coalesce(to_jsonb(v)-array['draft_id','revision','recorded_by','recorded_at'],'{}'::jsonb);
  missing:=array_remove(array[
    case when v.proposed_operator_id is null then 'franchisee' end,
    case when v.agreement_ref is null then 'agreement_ref' end,
    case when v.transfer_effective_at is null then 'transfer_effective_at' end,
    case when v.currency is null then 'currency' end,
    case when v.rent_amount is null or (v.rent_amount>0 and (v.rent_period is null or v.rent_recipient is null)) then 'rent' end,
    case when v.royalty_mode is null or (v.royalty_mode='fixed' and (v.royalty_fixed_amount is null or v.royalty_period is null)) or (v.royalty_mode='percent' and (v.royalty_percent is null or v.royalty_basis is null or v.royalty_period is null)) or (v.royalty_mode='hybrid' and (v.royalty_fixed_amount is null or v.royalty_percent is null or v.royalty_basis is null or v.royalty_period is null)) then 'royalty' end,
    case when v.entry_fee_amount is null then 'entry_fee' end,
    case when v.deposit_amount is null or (v.deposit_amount>0 and (v.deposit_holder is null or v.deposit_purpose is null or v.deposit_refund_terms is null)) then 'deposit' end,
    case when v.payment_terms is null then 'payment_terms' end,
    case when v.supply_terms is null then 'supply_terms' end,
    case when v.inventory_handover_ref is null then 'inventory_handover' end,
    case when v.financial_settlement_ref is null then 'financial_settlement' end,
    case when v.lease_handover_ref is null then 'lease_handover' end,
    case when v.staff_access_ref is null then 'staff_access' end,
    case when v.payment_account_ref is null then 'payment_account' end
  ],null);
  return jsonb_build_object('draft_id',d.id,'node_code',d.node_code,'revision',d.revision,'status',d.status,'terms',terms,'missing',to_jsonb(missing),'transfer_authorized',false,'billing_authorized',false);
end;
$$;
revoke all on function umma_private.erp_franchise_draft_owner(bigint,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function umma_private.erp_franchise_draft_owner(bigint,text,jsonb) to service_role;
create function public.erp_franchise_draft_owner(p_actor bigint,p_action text,p_payload jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select umma_private.erp_franchise_draft_owner(p_actor,p_action,p_payload) $$;
revoke all on function public.erp_franchise_draft_owner(bigint,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.erp_franchise_draft_owner(bigint,text,jsonb) to service_role;
comment on function public.erp_franchise_draft_owner(bigint,text,jsonb) is 'Owner-only franchise handover draft and immutable proposed terms revisions. No change to legal operator, staff rights, payments, stock or financial ledger.';
