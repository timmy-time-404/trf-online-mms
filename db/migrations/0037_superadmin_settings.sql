-- Settings a SUPER_ADMIN changes in the app instead of through a developer.
-- One typed row: a new setting is a new column with its own CHECK.
CREATE TABLE public.app_settings (
  id uuid PRIMARY KEY DEFAULT '00000000-0000-0000-0000-000000000001'
    CONSTRAINT app_settings_single_row CHECK (id = '00000000-0000-0000-0000-000000000001'),
  -- The first password is the guessable employee ID, so it may never stay valid indefinitely.
  temporary_password_days integer NOT NULL DEFAULT 7
    CONSTRAINT app_settings_temporary_password_days_check CHECK (temporary_password_days BETWEEN 1 AND 30),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_settings DEFAULT VALUES;
REVOKE ALL ON public.app_settings FROM PUBLIC;
GRANT SELECT, UPDATE (temporary_password_days, updated_at) ON public.app_settings TO trf_auth_runtime;
-- Restarting the validity period never touches the password itself.
GRANT UPDATE (temporary_password_set_at) ON public.users TO trf_auth_runtime;

ALTER TABLE public.admin_audit DROP CONSTRAINT admin_audit_entity_check;
ALTER TABLE public.admin_audit ADD CONSTRAINT admin_audit_entity_check
  CHECK (entity IN ('USER','EMPLOYEE','HOTEL','LOCATION','TRF','SETTING','OUTBOX'));

-- Demo accounts are marked in the database. The runtime role cannot write the mark, so the
-- delete function below can never be pointed at a real account.
ALTER TABLE public.employees ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.users ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.users ADD CONSTRAINT users_demo_not_admin_check CHECK (NOT (is_demo AND role = 'SUPER_ADMIN'));

-- The accounts created by hand for the December 2026 demo.
UPDATE public.employees SET is_demo = true WHERE employee_code = '9990001' AND employee_name LIKE 'DEMO%';
UPDATE public.users u SET is_demo = true FROM public.employees e
  WHERE e.is_demo AND u.account_employee_id = e.id AND u.username LIKE 'demo.%' AND u.role <> 'SUPER_ADMIN';

CREATE FUNCTION public.save_demo_accounts(p_actor_user_id uuid, p_phone text, p_department text, p_password_hashes jsonb)
RETURNS TABLE(user_id uuid, username text, role text, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
DECLARE
  v_department text;
  v_employee uuid;
  v_user uuid;
  v_role text;
  v_hash text;
  v_scope text;
BEGIN
  PERFORM 1 FROM public.require_roster_os_actor(p_actor_user_id, ARRAY['SUPER_ADMIN']);
  PERFORM pg_advisory_xact_lock(hashtextextended('DEMO_ACCOUNTS', 0));

  SELECT rm.name INTO v_department FROM public.reference_master rm
    WHERE rm.category = 'DEPARTMENT' AND coalesce(rm.is_active, true)
      AND public.normalize_department(rm.name) = public.normalize_department(p_department) LIMIT 1;
  IF v_department IS NULL THEN
    RAISE EXCEPTION 'Department tidak tersedia pada master data.' USING ERRCODE = '22023';
  END IF;

  SELECT e.id INTO v_employee FROM public.employees e WHERE e.is_demo ORDER BY e.created_at, e.id LIMIT 1 FOR UPDATE;
  IF v_employee IS NULL THEN
    INSERT INTO public.employees(employee_code, employee_name, employee_type, email, phone, department, section, job_title, join_date, is_demo)
      SELECT min(code)::text, 'DEMO - Akun Contoh', 'EMPLOYEE', 'demo@example.invalid', p_phone, v_department, '',
        'Akun demo', public.business_date(now()), true
      FROM generate_series(9990001, 9990099) code
      WHERE NOT EXISTS (SELECT FROM public.employees e WHERE e.employee_code = code::text)
      RETURNING id INTO v_employee;
  ELSE
    UPDATE public.employees SET phone = p_phone, department = v_department, is_active = true WHERE id = v_employee;
  END IF;

  FOREACH v_role IN ARRAY ARRAY['EMPLOYEE','ADMIN_DEPT','HOD','HR','PM','GA'] LOOP
    v_hash := p_password_hashes ->> v_role;
    IF v_hash IS NULL OR length(v_hash) < 20 THEN
      RAISE EXCEPTION 'Password hash akun demo tidak valid.' USING ERRCODE = '22023';
    END IF;
    v_scope := CASE WHEN v_role IN ('EMPLOYEE','ADMIN_DEPT','HOD') THEN v_department END;
    SELECT u.id INTO v_user FROM public.users u WHERE u.is_demo AND u.role = v_role ORDER BY u.created_at, u.id LIMIT 1 FOR UPDATE;
    created := v_user IS NULL;
    IF created THEN
      INSERT INTO public.users(username, email, role, department, employee_id, account_employee_id, password_hash,
          must_change_password, is_active, is_demo)
        VALUES ('demo.' || lower(replace(v_role, '_', '')), 'demo@example.invalid', v_role, v_scope,
          CASE WHEN v_role = 'EMPLOYEE' THEN v_employee END, v_employee, v_hash, true, true, true)
        RETURNING id INTO v_user;
    ELSE
      UPDATE public.users u SET password_hash = v_hash, must_change_password = true, is_active = true, department = v_scope
        WHERE u.id = v_user;
      UPDATE public.app_sessions s SET revoked_at = now(), revoke_reason = 'PASSWORD_RESET_BY_ADMIN'
        WHERE s.user_id = v_user AND s.revoked_at IS NULL;
    END IF;
    IF v_role = 'EMPLOYEE' THEN UPDATE public.employees SET user_id = v_user WHERE id = v_employee; END IF;
    SELECT u.id, u.username, u.role INTO user_id, username, role FROM public.users u WHERE u.id = v_user;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- Removes demo accounts. One that already acted on business data is deactivated instead,
-- because deleting it would leave a TRF history that no longer says who approved it.
CREATE FUNCTION public.delete_demo_accounts(p_actor_user_id uuid)
RETURNS TABLE(user_id uuid, username text, role text, deleted boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_user record;
  v_employee uuid;
BEGIN
  PERFORM 1 FROM public.require_roster_os_actor(p_actor_user_id, ARRAY['SUPER_ADMIN']);
  PERFORM pg_advisory_xact_lock(hashtextextended('DEMO_ACCOUNTS', 0));
  -- Employees before users, the lock order of employee management.
  PERFORM 1 FROM public.employees e WHERE e.is_demo ORDER BY e.id FOR UPDATE;

  FOR v_user IN SELECT u.id, u.username, u.role FROM public.users u WHERE u.is_demo ORDER BY u.id FOR UPDATE LOOP
    deleted := false;
    -- References without a restricting foreign key; the others raise foreign_key_violation.
    IF NOT EXISTS (SELECT FROM public.status_history h WHERE h.changed_by = v_user.id::text)
      AND NOT EXISTS (SELECT FROM public.trfs t WHERE t.created_by_user_id = v_user.id)
      AND NOT EXISTS (SELECT FROM public.admin_audit a WHERE a.actor_user_id = v_user.id)
      AND NOT EXISTS (SELECT FROM public.employee_roster_assignments r WHERE r.assigned_by_user_id = v_user.id)
      AND NOT EXISTS (SELECT FROM public.employee_site_cycles c WHERE c.created_by_user_id = v_user.id)
    THEN
      BEGIN
        DELETE FROM public.users u WHERE u.id = v_user.id;
        deleted := true;
      EXCEPTION WHEN foreign_key_violation THEN deleted := false;
      END;
    END IF;
    IF NOT deleted THEN
      UPDATE public.users u SET is_active = false WHERE u.id = v_user.id;
      UPDATE public.app_sessions s SET revoked_at = now(), revoke_reason = 'USER_DEACTIVATED'
        WHERE s.user_id = v_user.id AND s.revoked_at IS NULL;
    END IF;
    user_id := v_user.id; username := v_user.username; role := v_user.role;
    RETURN NEXT;
  END LOOP;

  FOR v_employee IN SELECT e.id FROM public.employees e WHERE e.is_demo LOOP
    BEGIN
      DELETE FROM public.employees e WHERE e.id = v_employee;
    EXCEPTION WHEN foreign_key_violation THEN
      UPDATE public.employees e SET is_active = false WHERE e.id = v_employee;
    END;
  END LOOP;
END;
$$;

-- Role accounts had no recovery path: HR can only reset through the owner's EMPLOYEE account.
CREATE FUNCTION public.reset_role_account_password(p_actor_user_id uuid, p_user_id uuid, p_password_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.require_roster_os_actor(p_actor_user_id, ARRAY['SUPER_ADMIN']);
  IF p_password_hash IS NULL OR length(p_password_hash) < 20 THEN
    RAISE EXCEPTION 'Password hash tidak valid.' USING ERRCODE = '22023';
  END IF;
  IF p_actor_user_id = p_user_id THEN
    RAISE EXCEPTION 'Gunakan menu Ganti Password untuk akun sendiri.' USING ERRCODE = '55000';
  END IF;
  UPDATE public.users SET password_hash = p_password_hash, must_change_password = true
    WHERE id = p_user_id AND is_active AND role <> 'EMPLOYEE';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hanya akun role yang aktif dapat direset di sini. Password karyawan direset di halaman Employees.' USING ERRCODE = '55000';
  END IF;
  UPDATE public.app_sessions SET revoked_at = now(), revoke_reason = 'PASSWORD_RESET_BY_ADMIN'
    WHERE user_id = p_user_id AND revoked_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.save_demo_accounts(uuid,text,text,jsonb), public.delete_demo_accounts(uuid),
  public.reset_role_account_password(uuid,uuid,text) FROM PUBLIC;
ALTER FUNCTION public.save_demo_accounts(uuid,text,text,jsonb) OWNER TO trf_definer;
ALTER FUNCTION public.delete_demo_accounts(uuid) OWNER TO trf_definer;
ALTER FUNCTION public.reset_role_account_password(uuid,uuid,text) OWNER TO trf_definer;
GRANT EXECUTE ON FUNCTION public.save_demo_accounts(uuid,text,text,jsonb), public.delete_demo_accounts(uuid),
  public.reset_role_account_password(uuid,uuid,text) TO trf_auth_runtime;
