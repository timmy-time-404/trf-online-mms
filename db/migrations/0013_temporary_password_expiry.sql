-- Owner decision Q3b: an employee's first password is their birth date (DDMMYYYY), must be
-- changed at first login, and expires when unused for 7 days. A birth date is easy to
-- learn, so an unused one must not stay valid indefinitely. Login checks the timestamp.
ALTER TABLE public.users ADD COLUMN temporary_password_set_at timestamptz;
UPDATE public.users SET temporary_password_set_at = now() WHERE must_change_password;

-- Every path that issues a temporary password (onboarding, HR reset, User Management,
-- bootstrap) sets must_change_password, so the database stamps it in one place.
CREATE FUNCTION public.users_track_temporary_password() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT NEW.must_change_password THEN
    NEW.temporary_password_set_at := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NOT OLD.must_change_password THEN
    NEW.temporary_password_set_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_track_temporary_password BEFORE INSERT OR UPDATE OF password_hash, must_change_password
  ON public.users FOR EACH ROW EXECUTE FUNCTION public.users_track_temporary_password();

-- Employee Management stores the birth date the first password is made from.
GRANT UPDATE (birth_date) ON public.employees TO trf_auth_runtime;

-- Login records why a correct password was refused.
ALTER TABLE public.app_login_attempts DROP CONSTRAINT app_login_attempts_failure_reason_check;
ALTER TABLE public.app_login_attempts ADD CONSTRAINT app_login_attempts_failure_reason_check CHECK (failure_reason IS NULL
  OR failure_reason IN ('INVALID_CREDENTIALS', 'ACCOUNT_INACTIVE', 'RATE_LIMITED', 'SERVER_ERROR', 'TEMPORARY_PASSWORD_EXPIRED'));
