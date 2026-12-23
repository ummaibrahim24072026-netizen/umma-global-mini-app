alter table public.cafe_recipe_measurements add column pilaf_yield jsonb;
alter table public.cafe_recipe_measurements add constraint cafe_recipe_pilaf_yield_object check (pilaf_yield is null or (jsonb_typeof(pilaf_yield)='object' and kind in ('cooking','portion')));
grant select (pilaf_yield), insert (pilaf_yield), update (pilaf_yield) on public.cafe_recipe_measurements to service_role;