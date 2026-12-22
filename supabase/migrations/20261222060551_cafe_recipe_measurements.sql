create table public.cafe_recipe_measurements (
  id uuid primary key,
  location_id uuid not null references public.locations(id),
  actor_id bigint not null,
  kind text not null check (kind in ('prep','dough','filling','forming','cooking','portion','other')),
  name text not null check (char_length(name) between 1 and 160),
  output_quantity numeric not null check (output_quantity > 0 and output_quantity <= 1000000),
  output_unit text not null check (output_unit in ('kg','g','l','ml','pcs','portion')),
  output_weight_g numeric check (output_weight_g > 0 and output_weight_g <= 100000000),
  inputs jsonb not null check (jsonb_typeof(inputs)='array' and jsonb_array_length(inputs) between 1 and 50),
  notes text not null default '' check (char_length(notes)<=1500),
  created_at timestamptz not null default now()
);
alter table public.cafe_recipe_measurements enable row level security;
revoke all on public.cafe_recipe_measurements from public,anon,authenticated;
grant select,insert on public.cafe_recipe_measurements to service_role;
create index cafe_recipe_measurements_location_created_idx on public.cafe_recipe_measurements(location_id,created_at desc,id);
grant execute on function umma_private.owner_permission(bigint,uuid) to service_role;
create function public.cafe_recipe_measurement_access(p_actor bigint,p_location uuid)
returns text language sql stable security invoker set search_path='' as $$
  select umma_private.owner_permission(p_actor,p_location)
$$;
revoke all on function public.cafe_recipe_measurement_access(bigint,uuid) from public,anon,authenticated;
grant execute on function public.cafe_recipe_measurement_access(bigint,uuid) to service_role;
