BEGIN;

CREATE TABLE umma_private.cafe_menu_interests (
  activity_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  visitor_id uuid NOT NULL REFERENCES umma_private.cafe_menu_visitors(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('dish','cart','category','menu','app')),
  target text NOT NULL CHECK (target ~ '^[a-z0-9_-]{1,60}$'),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (activity_day, visitor_id, kind, target)
);
CREATE INDEX cafe_menu_interests_visitor_idx ON umma_private.cafe_menu_interests(visitor_id);
ALTER TABLE umma_private.cafe_menu_interests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE umma_private.cafe_menu_interests FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.cafe_menu_interest(p_hash text, p_point text, p_installed boolean, p_kind text, p_target text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF current_setting('request.jwt.claims',true)::jsonb->>'role' IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('dish','cart','category','menu','app')
    OR p_target IS NULL OR p_target !~ '^[a-z0-9_-]{1,60}$' THEN
    RAISE EXCEPTION 'Invalid activity';
  END IF;
  IF p_kind IN ('dish','cart') THEN
    IF p_target !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
      RETURN '{"ok":true}';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.products WHERE id=p_target::uuid) THEN
      RETURN '{"ok":true}';
    END IF;
  END IF;

  IF (p_kind='app' AND p_target NOT IN ('cafe','market','b2b','islam','quran','rent'))
    OR (p_kind='category' AND p_target NOT IN ('breakfast','soups','mains','grill','salads','bakery','desserts','drinks','sauces','other'))
    OR (p_kind='menu' AND p_target NOT IN ('combo','breakfast','special','lunch','dinner','daily','dish-day','family','cooking','custom')) THEN
    RETURN '{"ok":true}';
  END IF;

  PERFORM public.cafe_menu_visit(p_hash,p_point,p_installed);
  INSERT INTO umma_private.cafe_menu_interests(visitor_id,kind,target)
  SELECT id,p_kind,p_target FROM umma_private.cafe_menu_visitors WHERE token_hash=p_hash
  ON CONFLICT (activity_day,visitor_id,kind,target) DO UPDATE
    SET last_seen_at=greatest(cafe_menu_interests.last_seen_at,excluded.last_seen_at);
  RETURN '{"ok":true}';
END $$;

CREATE FUNCTION public.cafe_app_analytics(p_actor bigint, p_days integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  first_day date;
  result jsonb;
BEGIN
  IF current_setting('request.jwt.claims',true)::jsonb->>'role' IS DISTINCT FROM 'service_role'
    OR NOT EXISTS (SELECT 1 FROM public.telegram_users
                   WHERE telegram_id=p_actor AND is_active AND role='super_admin') THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
  END IF;
  IF p_days IS NULL OR p_days NOT IN (1,7,30) THEN RAISE EXCEPTION 'Invalid period'; END IF;
  first_day := today - (p_days - 1);

  WITH active_days AS MATERIALIZED (
    SELECT DISTINCT v.visitor_id, day.activity_day::date AS activity_day
    FROM umma_private.cafe_menu_visits v
    CROSS JOIN LATERAL generate_series(
      greatest((v.started_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,first_day-29)::timestamp,
      least((v.last_seen_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,today)::timestamp,
      interval '1 day'
    ) day(activity_day)
    WHERE v.last_seen_at >= ((first_day-29)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
  ), first_visits AS MATERIALIZED (
    SELECT v.visitor_id, (min(v.started_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS first_seen
    FROM (SELECT DISTINCT visitor_id FROM active_days WHERE activity_day>=first_day) d
    JOIN umma_private.cafe_menu_visits v USING (visitor_id)
    GROUP BY v.visitor_id
  ), frequency AS (
    SELECT visitor_id,activity_day,
      count(*) OVER (PARTITION BY visitor_id ORDER BY activity_day::timestamp
                     RANGE BETWEEN interval '29 days' PRECEDING AND CURRENT ROW) AS days_active
    FROM active_days
  ), daily AS (
    SELECT day::date AS day, count(f.visitor_id) AS total,
      count(*) FILTER (WHERE v.first_seen=day::date) AS new,
      count(*) FILTER (WHERE v.first_seen<day::date) AS returning,
      count(*) FILTER (WHERE f.days_active>=3) AS regular
    FROM generate_series(first_day::timestamp,today::timestamp,interval '1 day') day
    LEFT JOIN frequency f ON f.activity_day=day::date
    LEFT JOIN first_visits v ON v.visitor_id=f.visitor_id
    GROUP BY day
  ), interests AS MATERIALIZED (
    SELECT i.*, coalesce(nullif(p.name_ru,''),nullif(p.name_en,''),nullif(p.name_vi,''),i.target) AS label
    FROM umma_private.cafe_menu_interests i
    LEFT JOIN public.products p ON p.id=(CASE WHEN i.kind IN ('dish','cart') THEN i.target::uuid END)
    WHERE i.activity_day BETWEEN first_day AND today
  ), top_interest AS (
    SELECT kind,target,label, count(DISTINCT visitor_id) AS visitors,
      row_number() OVER (PARTITION BY kind ORDER BY count(DISTINCT visitor_id) DESC,label,target) AS rank
    FROM interests GROUP BY kind,target,label
  ), recent_visitors AS (
    SELECT visitor_id, max(last_seen_at) AS last_seen
    FROM interests GROUP BY visitor_id ORDER BY last_seen DESC,visitor_id LIMIT 20
  ), activity AS (
    SELECT d.visitor_id AS id,d.last_seen,c.name,v.first_seen,
      (SELECT count(*) FROM active_days a WHERE a.visitor_id=d.visitor_id AND a.activity_day>=today-29) AS days_active,
      (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.last_seen_at DESC,e.kind,e.target)
       FROM (SELECT kind,target,label,last_seen_at FROM interests WHERE visitor_id=d.visitor_id
             ORDER BY last_seen_at DESC,kind,target LIMIT 12) e) AS events
    FROM recent_visitors d JOIN umma_private.cafe_menu_visitors g ON g.id=d.visitor_id
    JOIN first_visits v ON v.visitor_id=d.visitor_id
    LEFT JOIN umma_private.cafe_connect_clients c ON c.token_hash=g.token_hash
  )
  SELECT jsonb_build_object(
    'ok',true,
    'uniqueVisitors',(SELECT count(*) FROM first_visits),
    'daily',(SELECT jsonb_agg(to_jsonb(d) ORDER BY day DESC) FROM daily d),
    'interests',(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY kind,rank),'[]') FROM top_interest i WHERE rank<=10),
    'activity',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY last_seen DESC,id),'[]') FROM activity a)
  ) INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.cafe_menu_interest(text,text,boolean,text,text),
  public.cafe_app_analytics(bigint,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_menu_interest(text,text,boolean,text,text),
  public.cafe_app_analytics(bigint,integer) TO service_role;

COMMIT;
