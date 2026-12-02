BEGIN;

-- Trial lots are kept outside the live inventory, reservation and finance ledgers.
CREATE TABLE umma_private.cafe_trial_opening_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL REFERENCES umma_private.cafe_opening_drafts(id),
  stock_item_id uuid NOT NULL REFERENCES public.stock_items(id),
  source text NOT NULL CHECK (source IN ('warehouse','kitchen','ready_menu')),
  base_unit text NOT NULL,
  quantity numeric NOT NULL CHECK (quantity>0),
  reserved numeric NOT NULL CHECK (reserved>=0 AND reserved<=quantity),
  unit_cost_vnd numeric(18,4),
  cost_status text NOT NULL CHECK (cost_status IN ('confirmed','estimated','unvalued')),
  CHECK ((cost_status='unvalued' AND unit_cost_vnd IS NULL) OR
         (cost_status<>'unvalued' AND unit_cost_vnd IS NOT NULL AND unit_cost_vnd>=0)),
  opened_by bigint NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (draft_id,stock_item_id,source)
);
ALTER TABLE umma_private.cafe_trial_opening_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_trial_opening_batches FROM PUBLIC, anon, authenticated;

CREATE FUNCTION umma_private.cafe_trial_opening_summary(p_draft uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('revision',d.revision,'openedAt',min(b.opened_at),
    'batchCount',count(*),'unvaluedCount',count(*) FILTER(WHERE b.unit_cost_vnd IS NULL),
    'excludedCount',(d.stock_snapshot->>'reviewCount')::integer,
    'knownSubtotalVnd',sum(b.quantity*b.unit_cost_vnd),
    'batches',jsonb_agg(jsonb_build_object(
      'id',b.id,'source',b.source,'unit',b.base_unit,'quantity',b.quantity,
      'reserved',b.reserved,'costStatus',b.cost_status,'unitCostVnd',b.unit_cost_vnd,
      'name_ru',r.value->>'name_ru','name_vi',r.value->>'name_vi','name_en',r.value->>'name_en')
      ORDER BY r.ordinality))
  FROM umma_private.cafe_opening_drafts d
  JOIN umma_private.cafe_trial_opening_batches b ON b.draft_id=d.id
  JOIN LATERAL jsonb_array_elements(d.stock_snapshot->'rows') WITH ORDINALITY r(value,ordinality)
    ON r.value->>'stock_item_id'=b.stock_item_id::text AND r.value->>'source'=b.source
  WHERE d.id=p_draft
  GROUP BY d.id;
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_trial_opening_summary(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.cafe_owner_opening_trial(p_actor bigint,p_location uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE latest_draft uuid;
BEGIN
  IF umma_private.owner_permission(p_actor,p_location) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE='42501';
  END IF;
  SELECT d.id INTO latest_draft
  FROM umma_private.cafe_opening_drafts d WHERE d.location_id=p_location
    AND EXISTS (SELECT 1 FROM umma_private.cafe_trial_opening_batches b WHERE b.draft_id=d.id)
  ORDER BY d.revision DESC LIMIT 1;
  RETURN umma_private.cafe_trial_opening_summary(latest_draft);
END
$$;

CREATE FUNCTION public.cafe_owner_opening_trial_start(p_actor bigint,p_location uuid,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  draft umma_private.cafe_opening_drafts%ROWTYPE;
  review jsonb;
  report jsonb;
BEGIN
  IF umma_private.owner_permission(p_actor,p_location) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE='42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cafe-opening-draft:'||p_location::text,0));
  SELECT * INTO draft FROM umma_private.cafe_opening_drafts
  WHERE location_id=p_location AND revision=p_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'Сначала сохраните черновик сверки'; END IF;
  report:=umma_private.cafe_trial_opening_summary(draft.id);
  IF report IS NOT NULL THEN RETURN report; END IF;

  IF EXISTS(SELECT 1 FROM umma_private.cafe_opening_drafts
      WHERE location_id=p_location AND revision>p_revision) THEN
    RAISE EXCEPTION 'Откройте последний черновик сверки';
  END IF;
  review:=public.cafe_owner_opening_review(p_actor,p_location);
  IF md5((review->'rows')::text) IS DISTINCT FROM draft.stock_fingerprint THEN
    RAISE EXCEPTION 'Остатки изменились. Обновите черновик сверки';
  END IF;

  INSERT INTO umma_private.cafe_trial_opening_batches(
    draft_id,stock_item_id,source,base_unit,quantity,reserved,unit_cost_vnd,cost_status,opened_by)
  SELECT draft.id,(r.value->>'stock_item_id')::uuid,r.value->>'source',r.value->>'base_unit',
    (r.value->>'quantity')::numeric,(r.value->>'reserved')::numeric,
    (r.value->>'draft_unit_cost_vnd')::numeric,r.value->>'draft_status',p_actor
  FROM jsonb_array_elements(draft.stock_snapshot->'rows') r
  WHERE r.value->>'opening_status'='candidate' AND (r.value->>'quantity')::numeric>0;

  IF NOT FOUND THEN RAISE EXCEPTION 'Нет остатков для тестовых партий'; END IF;
  RETURN umma_private.cafe_trial_opening_summary(draft.id);
END
$$;

REVOKE ALL ON FUNCTION public.cafe_owner_opening_trial(bigint,uuid),
 public.cafe_owner_opening_trial_start(bigint,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_owner_opening_trial(bigint,uuid),
 public.cafe_owner_opening_trial_start(bigint,uuid,integer) TO service_role;

COMMIT;
