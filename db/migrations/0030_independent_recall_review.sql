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

-- Preserve 0023 lock order, dates and idempotency; check the caller before OS recovery too.
CREATE OR REPLACE FUNCTION public.confirm_early_recall_actual_return(p_actor_user_id uuid, p_early_recall_id uuid, p_actual_return_date date, p_remarks text DEFAULT NULL::text)
 RETURNS TABLE(early_recall_id uuid, recall_number text, employee_id uuid, os_ledger_id uuid, os_number text, os_generated_days integer, cycle_number smallint, os_status text, already_generated boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_actor public.users%rowtype;
    v_recall public.early_recall_requests%rowtype;
    v_lock_employee_id uuid;
begin
    select u.*
    into v_actor
    from public.users u
    where u.id = p_actor_user_id
      and coalesce(u.is_active, true) = true;

    if not found then
        raise exception 'Actor user tidak ditemukan atau tidak aktif.';
    end if;

    if v_actor.role not in ('GA', 'HR', 'SUPER_ADMIN') then
        raise exception
            'Role % tidak diizinkan confirm Actual Return.',
            v_actor.role;
    end if;

    select er.employee_id into v_lock_employee_id from public.early_recall_requests er
    where er.id = p_early_recall_id;
    if v_lock_employee_id is not null then
        perform pg_advisory_xact_lock(hashtextextended('EARLY_RECALL_OS:' || v_lock_employee_id::text, 0));
    end if;

    select er.*
    into v_recall
    from public.early_recall_requests er
    where er.id = p_early_recall_id
    for update;

    if not found then
        raise exception 'Early Recall tidak ditemukan.';
    end if;

    -- Recovery from RETURNED_TO_SITE can generate OS without a new review-history row.
    perform public.require_independent_employee_reviewer(v_actor.id,v_recall.employee_id);

    -- Retry setelah OS sudah terbentuk.
    if v_recall.status = 'OS_GENERATED' then
        return query
        select *
        from public.generate_early_recall_os(v_recall.id);
        return;
    end if;

    if v_recall.status not in ('TRAVEL_BOOKED', 'RETURNED_TO_SITE') then
        raise exception
            'Expected TRAVEL_BOOKED/RETURNED_TO_SITE, status saat ini %.',
            v_recall.status;
    end if;

    if (
        p_actual_return_date <= v_recall.approved_leave_start
        or p_actual_return_date > v_recall.approved_leave_end
    ) then
        raise exception
            'Actual Return Date harus setelah awal cuti dan tidak melewati akhir cuti.';
    end if;

    -- #12: the return cannot be confirmed before it happens (WITA business date).
    if p_actual_return_date > public.business_date() then
        raise exception
            'Actual Return Date (%) tidak boleh melebihi hari ini (%).',
            p_actual_return_date, public.business_date();
    end if;

    if v_recall.status = 'TRAVEL_BOOKED' then
        update public.early_recall_requests er
        set
            actual_return_date = p_actual_return_date,
            actual_return_confirmed_by_user_id = v_actor.id,
            actual_return_confirmed_at = now(),
            status = 'RETURNED_TO_SITE'
        where er.id = v_recall.id
      and er.status = v_recall.status
        returning er.*
        into v_recall;

        insert into public.early_recall_status_history (
            early_recall_id,
            from_status,
            to_status,
            actor_type,
            changed_by_user_id,
            changed_by_role,
            remarks,
            metadata
        )
        values (
            v_recall.id,
            'TRAVEL_BOOKED',
            'RETURNED_TO_SITE',
            'USER',
            v_actor.id,
            v_actor.role,
            coalesce(
                nullif(trim(coalesce(p_remarks, '')), ''),
                'Actual return to site confirmed.'
            ),
            jsonb_build_object(
                'actual_return_date', v_recall.actual_return_date,
                'actual_leave_days_used', v_recall.actual_leave_days_used,
                'unused_leave_days', v_recall.unused_leave_days
            )
        );
    end if;

    return query
    select *
    from public.generate_early_recall_os(v_recall.id);
end;
$function$;
