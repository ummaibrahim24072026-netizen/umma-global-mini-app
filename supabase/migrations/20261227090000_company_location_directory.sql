-- Add location metadata to the existing owner-only response without replacing accounting logic.
DO $migration$
DECLARE
  original text := pg_get_functiondef('public.umma_company_finance_summary(bigint,date,date)'::regprocedure);
  marker text := $m$'units',coalesce((SELECT jsonb_agg(to_jsonb(f)$m$;
  extra text := $q$'locations',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',l.id,'name',l.name,'city',l.city,'address',l.address,'type',l.location_type))
      FROM public.locations l WHERE l.id IN (
        SELECT location_id FROM financial_units UNION SELECT location_id FROM expenses
      )), '[]'::jsonb),
    $q$;
  actor bigint;
  d date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  old_report jsonb;
  new_report jsonb;
BEGIN
  IF position(marker in original)=0 OR position('''locations''' in original)>0 THEN
    RAISE EXCEPTION 'Unexpected company report definition';
  END IF;
  SELECT telegram_id INTO STRICT actor FROM public.telegram_users WHERE is_active AND role='super_admin' LIMIT 1;
  old_report := public.umma_company_finance_summary(actor,d,d);
  EXECUTE replace(original,marker,extra||marker);
  new_report := public.umma_company_finance_summary(actor,d,d);
  IF new_report-'locations' IS DISTINCT FROM old_report OR jsonb_typeof(new_report->'locations') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Company report mismatch';
  END IF;
END $migration$;