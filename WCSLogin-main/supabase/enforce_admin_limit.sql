BEGIN;

LOCK TABLE public.profiles IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  v_admin_count integer;
BEGIN
  SELECT count(*)
  INTO v_admin_count
  FROM public.profiles
  WHERE role = 'admin';

  IF v_admin_count > 3 THEN
    RAISE EXCEPTION
      'There are already % admin profiles; reduce this to three or fewer before applying the admin limit',
      v_admin_count;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.admin_role_slots (
  slot_id smallint PRIMARY KEY CHECK (slot_id BETWEEN 1 AND 3),
  user_id uuid UNIQUE REFERENCES public.profiles (id) ON DELETE SET NULL
);

INSERT INTO public.admin_role_slots (slot_id)
VALUES (1), (2), (3)
ON CONFLICT (slot_id) DO NOTHING;

UPDATE public.admin_role_slots AS s
SET user_id = NULL
WHERE s.user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = s.user_id
      AND p.role = 'admin'
  );

DO $$
DECLARE
  v_admin_id uuid;
  v_slot_id smallint;
BEGIN
  FOR v_admin_id IN
    SELECT p.id
    FROM public.profiles AS p
    WHERE p.role = 'admin'
      AND NOT EXISTS (
        SELECT 1
        FROM public.admin_role_slots AS s
        WHERE s.user_id = p.id
      )
    ORDER BY p.created_at, p.id
  LOOP
    SELECT s.slot_id
    INTO v_slot_id
    FROM public.admin_role_slots AS s
    WHERE s.user_id IS NULL
    ORDER BY s.slot_id
    LIMIT 1
    FOR UPDATE;

    IF v_slot_id IS NULL THEN
      RAISE EXCEPTION 'No administrator slot is available';
    END IF;

    UPDATE public.admin_role_slots
    SET user_id = v_admin_id
    WHERE slot_id = v_slot_id;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_admin_role_slot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slot_id smallint;
  v_needs_slot boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_needs_slot := NEW.role = 'admin';
  ELSIF OLD.role IS DISTINCT FROM NEW.role AND NEW.role = 'admin' THEN
    v_needs_slot := true;
  ELSIF OLD.role = 'admin' AND NEW.role <> 'admin' THEN
    UPDATE public.admin_role_slots
    SET user_id = NULL
    WHERE user_id = OLD.id;
  END IF;

  IF v_needs_slot THEN
    SELECT s.slot_id
    INTO v_slot_id
    FROM public.admin_role_slots AS s
    WHERE s.user_id IS NULL
    ORDER BY s.slot_id
    LIMIT 1
    FOR UPDATE;

    IF v_slot_id IS NULL THEN
      RAISE EXCEPTION 'At most three profiles may have the admin role'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.admin_role_slots
    SET user_id = NEW.id
    WHERE slot_id = v_slot_id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_admin_role_slot() FROM PUBLIC;

ALTER TABLE public.admin_role_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_role_slots FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS profiles_sync_admin_role_slot ON public.profiles;
CREATE TRIGGER profiles_sync_admin_role_slot
AFTER INSERT OR UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.sync_admin_role_slot();

COMMIT;
