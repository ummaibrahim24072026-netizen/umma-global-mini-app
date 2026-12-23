alter table public.cafe_recipe_measurements alter column output_quantity drop not null;
alter table public.cafe_recipe_measurements drop constraint cafe_recipe_measurements_output_quantity_check;
alter table public.cafe_recipe_measurements add constraint cafe_recipe_measurements_output_quantity_check check (
 (output_quantity is null and kind in ('cooking','portion'))
 or (output_quantity is not null and output_quantity <= 1000000 and
 (output_quantity > 0 or (kind='prep' and output_quantity=0 and prep_breakdown is not null)))
);