BEGIN;

-- Keep the breakfast card visible during a sales pause. The existing stock
-- override still returns zero portions and checkout still requires selling=true.
DO $$
DECLARE
  anchor constant text := 'AND (a->>''kind''<>''permanent'' OR a->>''selling''=''true'')';
  source text := pg_get_functiondef('umma_private.cafe_assortment_ready_rows(uuid,jsonb)'::regprocedure);
BEGIN
  IF strpos(source, 'UMMA-CAFE-BREAKFAST-SYRNIKI') > 0 THEN
    RETURN;
  END IF;
  IF strpos(source, anchor) = 0 THEN
    RAISE EXCEPTION 'Missing the cafe catalog sale filter';
  END IF;
  EXECUTE replace(source, anchor,
    'AND (a->>''kind''<>''permanent'' OR a->>''selling''=''true'' OR a->>''sku''=''UMMA-CAFE-BREAKFAST-SYRNIKI'')');
END;
$$;

COMMIT;
