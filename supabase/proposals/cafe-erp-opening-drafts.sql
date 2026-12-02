BEGIN;

CREATE TABLE umma_private.cafe_opening_drafts (
  id uuid PRIMARY KEY,
  location_id uuid NOT NULL REFERENCES public.locations(id),
  revision integer NOT NULL CHECK (revision > 0),
  actor bigint NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  stock_fingerprint text NOT NULL,
  estimates jsonb NOT NULL,
  stock_snapshot jsonb NOT NULL,
  UNIQUE (location_id, revision)
);
ALTER TABLE umma_private.cafe_opening_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_opening_drafts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.cafe_owner_opening_draft(p_actor bigint,p_location uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  review jsonb := public.cafe_owner_opening_review(p_actor,p_location);
  saved umma_private.cafe_opening_drafts%ROWTYPE;
BEGIN
  SELECT * INTO saved FROM umma_private.cafe_opening_drafts
  WHERE location_id=p_location ORDER BY revision DESC LIMIT 1;
  RETURN review || jsonb_build_object('fingerprint',md5((review->'rows')::text),
    'saved', CASE WHEN saved.id IS NOT NULL THEN jsonb_build_object('revision',saved.revision,
      'savedAt',saved.saved_at,'fingerprint',saved.stock_fingerprint,'estimates',saved.estimates) END);
END
$$;

CREATE FUNCTION public.cafe_owner_opening_draft_save(p_actor bigint,p_location uuid,
  p_key uuid,p_fingerprint text,p_revision integer,p_estimates jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved umma_private.cafe_opening_drafts%ROWTYPE;
  latest integer;
  review jsonb;
  stock_rows jsonb;
  entry jsonb;
  stock_row jsonb;
  planned_rows jsonb;
BEGIN
  IF umma_private.owner_permission(p_actor,p_location) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE='42501';
  END IF;
  IF p_key IS NULL OR p_revision IS NULL OR p_revision<0 OR coalesce(p_fingerprint,'') !~ '^[0-9a-f]{32}$'
    OR jsonb_typeof(p_estimates) IS DISTINCT FROM 'array' OR jsonb_array_length(p_estimates)>1000 THEN
    RAISE EXCEPTION 'Проверьте ведомость';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cafe-opening-draft:'||p_location::text,0));
  SELECT * INTO saved FROM umma_private.cafe_opening_drafts WHERE id=p_key;
  IF FOUND THEN
    IF (saved.location_id,saved.actor,saved.stock_fingerprint,saved.revision-1,saved.estimates)
       IS DISTINCT FROM (p_location,p_actor,p_fingerprint,p_revision,p_estimates) THEN
      RAISE EXCEPTION 'Ключ запроса уже использован';
    END IF;
    RETURN jsonb_build_object('revision',saved.revision,'savedAt',saved.saved_at);
  END IF;
  SELECT coalesce(max(revision),0) INTO latest FROM umma_private.cafe_opening_drafts WHERE location_id=p_location;
  IF latest<>p_revision THEN RAISE EXCEPTION 'Ведомость уже обновили. Загрузите её заново'; END IF;

  review:=public.cafe_owner_opening_review(p_actor,p_location);
  stock_rows:=review->'rows';
  IF md5(stock_rows::text)<>p_fingerprint THEN RAISE EXCEPTION 'Остатки изменились. Загрузите ведомость заново'; END IF;
  IF (review->>'candidateCount')::integer=0 THEN RAISE EXCEPTION 'Нет строк, готовых к сверке'; END IF;
  IF (SELECT count(DISTINCT (e.value->>'itemId',e.value->>'source')) FROM jsonb_array_elements(p_estimates) e)
     <>jsonb_array_length(p_estimates) THEN RAISE EXCEPTION 'Позиция повторяется'; END IF;

  FOR entry IN SELECT value FROM jsonb_array_elements(p_estimates) LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR coalesce(entry->>'status','') NOT IN ('confirmed','estimated','unvalued')
      OR char_length(coalesce(entry->>'note',''))>500
      OR (entry->>'status'='confirmed' AND nullif(btrim(entry->>'note'),'') IS NULL)
      OR (entry->>'status'='unvalued' AND entry->>'cost' IS NOT NULL)
      OR (entry->>'status'<>'unvalued' AND coalesce(entry->>'cost','') !~ '^[0-9]{1,14}(\.[0-9]{1,4})?$') THEN
      RAISE EXCEPTION 'Проверьте стоимость и основание оценки';
    END IF;
    SELECT r.value INTO stock_row FROM jsonb_array_elements(stock_rows) r
    WHERE r.value->>'opening_status'='candidate' AND r.value->>'stock_item_id'=entry->>'itemId'
      AND r.value->>'source'=entry->>'source';
    IF NOT FOUND THEN RAISE EXCEPTION 'Позиция не готова к сверке'; END IF;
  END LOOP;

  SELECT jsonb_agg(
    r.value || jsonb_build_object('draft_status', CASE
      WHEN r.value->>'opening_status'<>'candidate' THEN 'review_required'
      WHEN e.value IS NOT NULL THEN e.value->>'status'
      WHEN r.value->>'unit_cost_vnd' IS NOT NULL THEN 'estimated'
      ELSE 'unvalued' END, 'draft_unit_cost_vnd', CASE
      WHEN r.value->>'opening_status'<>'candidate' THEN NULL
      WHEN e.value IS NOT NULL THEN (e.value->>'cost')::numeric
      ELSE (r.value->>'unit_cost_vnd')::numeric END,
      'draft_cost_note',e.value->>'note') ORDER BY r.ordinality)
  INTO planned_rows
  FROM jsonb_array_elements(stock_rows) WITH ORDINALITY AS r(value,ordinality)
  LEFT JOIN LATERAL (
    SELECT value FROM jsonb_array_elements(p_estimates) v
    WHERE v.value->>'itemId'=r.value->>'stock_item_id' AND v.value->>'source'=r.value->>'source'
      AND r.value->>'opening_status'='candidate'
  ) e ON true;

  INSERT INTO umma_private.cafe_opening_drafts(id,location_id,revision,actor,stock_fingerprint,estimates,stock_snapshot)
  VALUES (p_key,p_location,latest+1,p_actor,p_fingerprint,p_estimates,review||jsonb_build_object('rows',planned_rows))
  RETURNING * INTO saved;
  RETURN jsonb_build_object('revision',saved.revision,'savedAt',saved.saved_at);
END
$$;

REVOKE ALL ON FUNCTION public.cafe_owner_opening_draft(bigint,uuid),
  public.cafe_owner_opening_draft_save(bigint,uuid,uuid,text,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_owner_opening_draft(bigint,uuid),
  public.cafe_owner_opening_draft_save(bigint,uuid,uuid,text,integer,jsonb) TO service_role;

COMMIT;
