BEGIN;

CREATE TABLE umma_private.cafe_daily_cash_balances (
  location_id uuid NOT NULL REFERENCES public.locations(id),
  business_day date NOT NULL,
  opening_vnd integer NOT NULL CHECK (opening_vnd >= 0),
  closing_vnd integer CHECK (closing_vnd >= 0),
  carry_vnd integer CHECK (carry_vnd >= 0),
  revision integer NOT NULL DEFAULT 1,
  updated_by bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, business_day),
  CHECK ((closing_vnd IS NULL) = (carry_vnd IS NULL)),
  CHECK (carry_vnd <= closing_vnd)
);

ALTER TABLE umma_private.cafe_daily_cash_balances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_daily_cash_balances FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA umma_private TO service_role;
GRANT SELECT, INSERT, UPDATE ON umma_private.cafe_daily_cash_balances TO service_role;

CREATE FUNCTION public.cafe_daily_cash_balance(
  p_actor bigint,
  p_location uuid,
  p_day date,
  p_revision integer DEFAULT NULL,
  p_opening integer DEFAULT NULL,
  p_closing integer DEFAULT NULL,
  p_carry integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  owner_access boolean;
  saved umma_private.cafe_daily_cash_balances%ROWTYPE;
BEGIN
  SELECT u.role = 'super_admin' INTO owner_access
  FROM public.telegram_users u
  JOIN public.locations l ON l.id = p_location AND l.is_active AND l.location_type = 'cafe'
  WHERE u.telegram_id = p_actor AND u.is_active
    AND (u.role = 'super_admin' OR (
      u.role IN ('employee', 'admin') AND EXISTS (
        SELECT 1 FROM public.cafe_staff s
        WHERE s.telegram_id = p_actor AND s.location_id = l.id
          AND s.is_active AND s.staff_role = 'manager'
      )
    ));

  IF owner_access IS NULL OR (p_revision IS NOT NULL AND NOT owner_access) THEN
    RAISE EXCEPTION 'DAILY_CASH_ACCESS';
  END IF;

  IF p_day IS NULL OR p_day > (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN
    RAISE EXCEPTION 'DAILY_CASH_INPUT';
  END IF;

  IF p_revision IS NULL THEN
    SELECT * INTO saved
    FROM umma_private.cafe_daily_cash_balances
    WHERE location_id = p_location AND business_day = p_day;
    IF NOT FOUND THEN
      SELECT carry_vnd INTO saved.opening_vnd
      FROM umma_private.cafe_daily_cash_balances
      WHERE location_id = p_location AND business_day = p_day - 1;
    END IF;
  ELSE
    IF p_revision < 0 OR p_opening IS NULL OR p_opening < 0
      OR (p_closing IS NULL) <> (p_carry IS NULL)
      OR p_closing < 0 OR p_carry < 0 OR p_carry > p_closing THEN
      RAISE EXCEPTION 'DAILY_CASH_INPUT';
    END IF;

    IF p_revision = 0 THEN
      INSERT INTO umma_private.cafe_daily_cash_balances
        (location_id, business_day, opening_vnd, closing_vnd, carry_vnd, updated_by)
      VALUES (p_location, p_day, p_opening, p_closing, p_carry, p_actor)
      ON CONFLICT (location_id, business_day) DO NOTHING
      RETURNING * INTO saved;
    ELSE
      UPDATE umma_private.cafe_daily_cash_balances
      SET opening_vnd = p_opening, closing_vnd = p_closing, carry_vnd = p_carry,
        revision = revision + 1, updated_by = p_actor, updated_at = now()
      WHERE location_id = p_location AND business_day = p_day AND revision = p_revision
      RETURNING * INTO saved;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'DAILY_CASH_CONFLICT';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'openingVnd', saved.opening_vnd,
    'closingVnd', saved.closing_vnd,
    'carryVnd', saved.carry_vnd,
    'revision', coalesce(saved.revision, 0),
    'canEdit', owner_access
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cafe_daily_cash_balance(bigint, uuid, date, integer, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_daily_cash_balance(bigint, uuid, date, integer, integer, integer, integer)
  TO service_role;

COMMIT;
