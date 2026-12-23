-- Allow only the trusted recipe Edge Function to update pending measurements.
-- Its existing staff, location and actor checks remain in force.
grant update (name, output_quantity, output_unit, output_weight_g, inputs, notes)
on public.cafe_recipe_measurements to service_role;
