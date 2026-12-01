CREATE TABLE umma_private.cafe_order_correction_owner (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  actor_id bigint NOT NULL REFERENCES public.telegram_users(telegram_id)
);
ALTER TABLE umma_private.cafe_order_correction_owner ENABLE ROW LEVEL SECURITY;

-- Bind the existing owner once. A project with no unique active owner remains unconfigured.
INSERT INTO umma_private.cafe_order_correction_owner (actor_id)
SELECT min(telegram_id) FROM public.telegram_users
WHERE is_active AND role = 'super_admin'
HAVING count(*) = 1;

CREATE OR REPLACE FUNCTION public.cafe_can_correct_orders(p_actor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT FROM umma_private.cafe_order_correction_owner o
      JOIN public.telegram_users u ON u.telegram_id = o.actor_id
    WHERE o.actor_id = p_actor AND u.is_active AND u.role = 'super_admin'
  );
$$;
