-- Reuse the same allocation rule for new accounts and explicit legacy transitions.
CREATE FUNCTION public.allocate_employee_login(p_employee_name text,p_employee_code text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public,pg_temp AS $$
DECLARE
  v_base text;
  v_candidate text;
  v_attempt integer := 0;
BEGIN
  IF p_employee_code !~ '^[0-9]{7}$' OR p_employee_code IS NULL THEN
    RAISE EXCEPTION 'Employee ID wajib tepat 7 digit angka.' USING ERRCODE='22023';
  END IF;
  v_base := left(btrim(regexp_replace(lower(regexp_replace(normalize(coalesce(p_employee_name,''),NFKD),
    U&'[\0300-\036f]','','g')) COLLATE "C",'[^a-z0-9]+','.','g'),'.'),100);
  IF v_base = '' OR v_base !~ '[a-z]' THEN v_base := 'employee.' || p_employee_code; END IF;
  PERFORM pg_advisory_xact_lock(174231,5);
  v_candidate := v_base;
  WHILE EXISTS (SELECT FROM public.users WHERE lower(username)=v_candidate) LOOP
    v_attempt := v_attempt+1;
    v_candidate := v_base || '.' || p_employee_code || CASE WHEN v_attempt>1 THEN '.' || v_attempt::text ELSE '' END;
  END LOOP;
  RETURN v_candidate;
END;
$$;
REVOKE ALL ON FUNCTION public.allocate_employee_login(text,text) FROM PUBLIC;
ALTER FUNCTION public.allocate_employee_login(text,text) OWNER TO trf_definer;

CREATE OR REPLACE FUNCTION public.assign_employee_login_username() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public,pg_temp AS $$
DECLARE v_name text; v_code text;
BEGIN
  IF NEW.role <> 'EMPLOYEE' OR NEW.employee_id IS NULL THEN RETURN NEW; END IF;
  SELECT employee_name,employee_code INTO v_name,v_code FROM public.employees WHERE id=NEW.employee_id;
  IF NOT FOUND OR NEW.username IS DISTINCT FROM v_code THEN RETURN NEW; END IF;
  NEW.username := public.allocate_employee_login(v_name,v_code);
  RETURN NEW;
END;
$$;
