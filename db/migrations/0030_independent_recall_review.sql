CREATE FUNCTION public.require_independent_employee_reviewer(p_actor_user_id uuid,p_employee_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public,pg_temp AS $$
DECLARE v_owner uuid;
BEGIN
  SELECT coalesce(u.account_employee_id,u.employee_id,
    (SELECT e.id FROM public.employees e WHERE e.user_id=u.id)) INTO v_owner
    FROM public.users u WHERE u.id=p_actor_user_id AND u.is_active=true;
  IF v_owner IS NULL OR NOT EXISTS (SELECT FROM public.employees WHERE id=v_owner AND is_active=true) THEN
    RAISE EXCEPTION 'PIC akun role belum ditetapkan atau tidak aktif. Hubungi Super Admin untuk menghubungkan akun ke Employee pemiliknya.'
      USING ERRCODE='42501';
  END IF;
  IF v_owner=p_employee_id THEN
    RAISE EXCEPTION 'Pengajuan pribadi harus diproses PIC lain yang berwenang. Akun role terpisah tetap milik orang yang sama.'
      USING ERRCODE='42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.require_independent_employee_reviewer(uuid,uuid) FROM PUBLIC;
ALTER FUNCTION public.require_independent_employee_reviewer(uuid,uuid) OWNER TO trf_definer;
GRANT EXECUTE ON FUNCTION public.require_independent_employee_reviewer(uuid,uuid) TO trf_auth_runtime;

-- Legacy RPCs append authoritative history in the same transaction as TRF/OS writes.
-- Guard that boundary too, so calling the RPC directly cannot bypass the API policy.
CREATE FUNCTION public.guard_early_recall_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public,pg_temp AS $$
DECLARE v_employee uuid;
BEGIN
  SELECT employee_id INTO v_employee FROM public.early_recall_requests WHERE id=NEW.early_recall_id;
  PERFORM public.require_independent_employee_reviewer(NEW.changed_by_user_id,v_employee);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_early_recall_review() FROM PUBLIC;
ALTER FUNCTION public.guard_early_recall_review() OWNER TO trf_definer;
CREATE TRIGGER early_recall_independent_review BEFORE INSERT ON public.early_recall_status_history
FOR EACH ROW WHEN (NEW.from_status IS DISTINCT FROM NEW.to_status AND
  NEW.to_status IN ('HR_VALIDATED','PM_APPROVED','GA_PROCESSING','TRAVEL_BOOKED','RETURNED_TO_SITE'))
EXECUTE FUNCTION public.guard_early_recall_review();
