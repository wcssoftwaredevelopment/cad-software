BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS address_line_1 text,
  ADD COLUMN IF NOT EXISTS address_line_2 text,
  ADD COLUMN IF NOT EXISTS pin_code text,
  ADD COLUMN IF NOT EXISTS gst_number text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_address_line_1_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_address_line_1_length
      CHECK (address_line_1 IS NULL OR char_length(address_line_1) <= 250);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_address_line_2_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_address_line_2_length
      CHECK (address_line_2 IS NULL OR char_length(address_line_2) <= 250);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_pin_code_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_pin_code_length
      CHECK (pin_code IS NULL OR char_length(pin_code) <= 20);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_gst_number_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_gst_number_length
      CHECK (gst_number IS NULL OR char_length(gst_number) <= 30);
  END IF;
END;
$$;

UPDATE public.profiles AS p
SET
  address_line_1 = COALESCE(NULLIF(btrim(p.address_line_1), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'address_line_1'), '')),
  address_line_2 = COALESCE(NULLIF(btrim(p.address_line_2), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'address_line_2'), '')),
  pin_code = COALESCE(NULLIF(btrim(p.pin_code), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'pin_code'), '')),
  gst_number = COALESCE(NULLIF(btrim(p.gst_number), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'gst_number'), ''))
FROM auth.users AS u
WHERE u.id = p.id;

CREATE OR REPLACE FUNCTION public.sync_profile_registered_details_from_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.profiles
  SET
    phone_number = CASE WHEN NEW.raw_user_meta_data ? 'mobile_number'
      THEN NULLIF(btrim(NEW.raw_user_meta_data ->> 'mobile_number'), '')
      ELSE phone_number END,
    company_name = CASE WHEN NEW.raw_user_meta_data ? 'company_name'
      THEN NULLIF(btrim(NEW.raw_user_meta_data ->> 'company_name'), '')
      ELSE company_name END,
    country = CASE WHEN NEW.raw_user_meta_data ? 'country'
      THEN NULLIF(btrim(NEW.raw_user_meta_data ->> 'country'), '')
      ELSE country END,
    city = CASE WHEN NEW.raw_user_meta_data ? 'city'
      THEN NULLIF(btrim(NEW.raw_user_meta_data ->> 'city'), '')
      ELSE city END,
    address_line_1 = CASE WHEN NEW.raw_user_meta_data ? 'address_line_1'
      THEN NULLIF(btrim(NEW.raw_user_meta_data ->> 'address_line_1'), '')
      ELSE address_line_1 END,
    address_line_2 = CASE WHEN NEW.raw_user_meta_data ? 'address_line_2'
      THEN NULLIF(btrim(NEW.raw_user_meta_data ->> 'address_line_2'), '')
      ELSE address_line_2 END,
    pin_code = CASE WHEN NEW.raw_user_meta_data ? 'pin_code'
      THEN NULLIF(btrim(NEW.raw_user_meta_data ->> 'pin_code'), '')
      ELSE pin_code END,
    gst_number = CASE WHEN NEW.raw_user_meta_data ? 'gst_number'
      THEN NULLIF(upper(btrim(NEW.raw_user_meta_data ->> 'gst_number')), '')
      ELSE gst_number END
  WHERE id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_registered_details_updated ON auth.users;
CREATE TRIGGER on_auth_user_registered_details_updated
AFTER INSERT OR UPDATE ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.sync_profile_registered_details_from_auth();

COMMIT;
