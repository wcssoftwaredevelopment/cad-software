BEGIN;

ALTER TABLE public.subscription_plans
  ALTER COLUMN currency SET DEFAULT 'INR';

ALTER TABLE public.payments
  ALTER COLUMN currency SET DEFAULT 'INR';

CREATE OR REPLACE FUNCTION public.enforce_inr_currency()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.currency := 'INR';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS subscription_plans_force_inr_currency
  ON public.subscription_plans;
CREATE TRIGGER subscription_plans_force_inr_currency
BEFORE INSERT OR UPDATE ON public.subscription_plans
FOR EACH ROW
EXECUTE FUNCTION public.enforce_inr_currency();

DROP TRIGGER IF EXISTS payments_force_inr_currency
  ON public.payments;
CREATE TRIGGER payments_force_inr_currency
BEFORE INSERT OR UPDATE ON public.payments
FOR EACH ROW
EXECUTE FUNCTION public.enforce_inr_currency();

UPDATE public.subscription_plans
SET currency = 'INR'
WHERE currency IS DISTINCT FROM 'INR';

UPDATE public.payments
SET currency = 'INR'
WHERE currency IS DISTINCT FROM 'INR';

COMMIT;
