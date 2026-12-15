-- Existing logins and explicit usernames stay unchanged. Legacy onboarding/import callers
-- request the employee code as their default; assign the name before RETURNING/audit capture.
CREATE FUNCTION public.assign_employee_login_username() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public,pg_temp AS $$
DECLARE
  v_name text;
  v_code text;
  v_base text;
  v_candidate text;
  v_attempt integer := 0;
BEGIN
  IF NEW.role <> 'EMPLOYEE' OR NEW.employee_id IS NULL THEN RETURN NEW; END IF;
  SELECT employee_name,employee_code INTO v_name,v_code FROM public.employees WHERE id=NEW.employee_id;
  IF NOT FOUND OR NEW.username IS DISTINCT FROM v_code THEN RETURN NEW; END IF;

  v_base := left(btrim(regexp_replace(lower(regexp_replace(normalize(v_name,NFKD),
    U&'[\0300-\036f]','','g')) COLLATE "C",'[^a-z0-9]+','.','g'),'.'),100);
  IF v_base = '' OR v_base !~ '[a-z]' THEN v_base := 'employee.' || v_code; END IF;
  -- Serialize default allocation across onboarding and import, including equal names.
  PERFORM pg_advisory_xact_lock(174231,5);
  v_candidate := v_base;
  WHILE EXISTS (SELECT FROM public.users WHERE lower(username)=v_candidate) LOOP
    v_attempt := v_attempt+1;
    v_candidate := v_base || '.' || v_code || CASE WHEN v_attempt>1 THEN '.' || v_attempt::text ELSE '' END;
  END LOOP;
  NEW.username := v_candidate;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_employee_login_username() FROM PUBLIC;
ALTER FUNCTION public.assign_employee_login_username() OWNER TO trf_definer;
CREATE TRIGGER users_assign_employee_login_username BEFORE INSERT ON public.users
FOR EACH ROW EXECUTE FUNCTION public.assign_employee_login_username();
