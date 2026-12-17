BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS company_name text,
  ADD COLUMN IF NOT EXISTS country text,
  ADD COLUMN IF NOT EXISTS city text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_company_name_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_company_name_length
      CHECK (company_name IS NULL OR char_length(company_name) <= 200);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_country_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_country_length
      CHECK (country IS NULL OR char_length(country) <= 100);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_city_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_city_length
      CHECK (city IS NULL OR char_length(city) <= 100);
  END IF;
END;
$$;

UPDATE public.profiles AS p
SET
  company_name = COALESCE(NULLIF(btrim(p.company_name), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'company_name'), '')),
  country = COALESCE(NULLIF(btrim(p.country), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'country'), '')),
  city = COALESCE(NULLIF(btrim(p.city), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'city'), '')),
  phone_number = COALESCE(NULLIF(btrim(p.phone_number), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'mobile_number'), ''))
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
    phone_number = NULLIF(btrim(NEW.raw_user_meta_data ->> 'mobile_number'), ''),
    company_name = NULLIF(btrim(NEW.raw_user_meta_data ->> 'company_name'), ''),
    country = NULLIF(btrim(NEW.raw_user_meta_data ->> 'country'), ''),
    city = NULLIF(btrim(NEW.raw_user_meta_data ->> 'city'), '')
  WHERE id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_registered_details_updated ON auth.users;
CREATE TRIGGER on_auth_user_registered_details_updated
AFTER INSERT OR UPDATE ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.sync_profile_registered_details_from_auth();

GRANT UPDATE (full_name, phone_number, company_name, country, city)
ON public.profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_profile(
  p_user_id uuid,
  p_full_name text DEFAULT NULL,
  p_phone_number text DEFAULT NULL,
  p_company_name text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_city text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  IF p_full_name IS NOT NULL AND char_length(btrim(p_full_name)) > 200 THEN
    RAISE EXCEPTION 'Full name is too long' USING ERRCODE = '22023';
  END IF;
  IF p_phone_number IS NOT NULL AND char_length(btrim(p_phone_number)) > 40 THEN
    RAISE EXCEPTION 'Phone number is too long' USING ERRCODE = '22023';
  END IF;
  IF p_company_name IS NOT NULL AND char_length(btrim(p_company_name)) > 200 THEN
    RAISE EXCEPTION 'Company name is too long' USING ERRCODE = '22023';
  END IF;
  IF p_country IS NOT NULL AND char_length(btrim(p_country)) > 100 THEN
    RAISE EXCEPTION 'Country is too long' USING ERRCODE = '22023';
  END IF;
  IF p_city IS NOT NULL AND char_length(btrim(p_city)) > 100 THEN
    RAISE EXCEPTION 'City is too long' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles
  SET
    full_name = COALESCE(NULLIF(btrim(p_full_name), ''), full_name),
    phone_number = CASE WHEN p_phone_number IS NULL THEN phone_number ELSE NULLIF(btrim(p_phone_number), '') END,
    company_name = CASE WHEN p_company_name IS NULL THEN company_name ELSE NULLIF(btrim(p_company_name), '') END,
    country = CASE WHEN p_country IS NULL THEN country ELSE NULLIF(btrim(p_country), '') END,
    city = CASE WHEN p_city IS NULL THEN city ELSE NULLIF(btrim(p_city), '') END
  WHERE id = p_user_id;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_user_id, target_table, target_id, details)
  VALUES (
    auth.uid(),
    'update_profile',
    p_user_id,
    'profiles',
    p_user_id,
    jsonb_build_object(
      'full_name', p_full_name,
      'phone_number', p_phone_number,
      'company_name', p_company_name,
      'country', p_country,
      'city', p_city
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_profile(uuid,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_profile(uuid,text,text,text,text,text) TO authenticated;

COMMIT;
