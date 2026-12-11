-- Till staff can receive a ready batch for their assigned cafe.
-- Opening counts, pauses and planning remain with kitchen staff and managers.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.cafe_ready_adjust(bigint,uuid,uuid,text,jsonb)'::regprocedure);
  current_roles constant text := $roles$s.staff_role IN ('kitchen','manager')$roles$;
BEGIN
  IF length(definition) - length(replace(definition, current_roles, '')) <> length(current_roles) THEN
    RAISE EXCEPTION 'Unexpected stock adjustment authorization';
  END IF;

  EXECUTE replace(definition, current_roles,
    $roles$(s.staff_role IN ('kitchen','manager')
      OR (s.staff_role = 'cashier' AND s.can_accept_payments AND p_mode = 'add'))$roles$);
END;
$migration$;
