-- Serialize Early Recall leave-period checks and OS generation per employee.
-- Keep the existing routine bodies, signatures, ownership and grants.

CREATE OR REPLACE FUNCTION public.create_early_recall_request(p_actor_user_id uuid, p_employee_id uuid, p_approved_leave_start date, p_approved_leave_end date, p_proposed_return_date date, p_reason text, p_source_trf_id uuid DEFAULT NULL::uuid, p_remarks text DEFAULT NULL::text)
 RETURNS TABLE(early_recall_id uuid, recall_number text, recall_status text, approved_leave_days integer, estimated_leave_days_used integer, estimated_unused_leave_days integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_actor public.users%rowtype;
    v_employee public.employees%rowtype;
    v_source_trf public.trfs%rowtype;
    v_recall public.early_recall_requests%rowtype;
    v_converted_recall text;
begin
    select u.*
    into v_actor
    from public.users u
    where u.id = p_actor_user_id
      and coalesce(u.is_active, true) = true;

    if not found then
        raise exception 'Actor user tidak ditemukan atau tidak aktif.';
    end if;

    if v_actor.role not in ('HOD', 'PM', 'SUPER_ADMIN') then
        raise exception
            'Role % tidak diizinkan membuat Early Recall.',
            v_actor.role;
    end if;

    select e.*
    into v_employee
    from public.employees e
    where e.id = p_employee_id
      and coalesce(e.is_active, true) = true;

    if not found then
        raise exception 'Employee tidak ditemukan atau tidak aktif.';
    end if;

    if (
        v_actor.role = 'HOD'
        and (
            public.normalize_department(v_actor.department) = ''
            or public.normalize_department(v_actor.department) <> public.normalize_department(v_employee.department)
        )
    ) then
        raise exception
            'HOD hanya dapat membuat Early Recall untuk department sendiri.';
    end if;

    if p_approved_leave_end < p_approved_leave_start then
        raise exception
            'Approved Leave End tidak boleh lebih awal dari Approved Leave Start.';
    end if;

    if (
        p_proposed_return_date <= p_approved_leave_start
        or p_proposed_return_date > p_approved_leave_end
    ) then
        raise exception
            'Proposed Return Date harus setelah tanggal mulai cuti dan tidak melewati tanggal akhir cuti.';
    end if;

    if p_reason is null or trim(p_reason) = '' then
        raise exception 'Reason for Recall wajib diisi.';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('EARLY_RECALL_OS:' || p_employee_id::text, 0));

    -- #13: a leave period that was already converted into OS cannot be recalled again.
    select er.recall_number
    into v_converted_recall
    from public.early_recall_requests er
    where er.employee_id = v_employee.id
      and er.status = 'OS_GENERATED'
      and daterange(er.approved_leave_start, er.approved_leave_end, '[]')
          && daterange(p_approved_leave_start, p_approved_leave_end, '[]')
    order by er.created_at
    limit 1;

    if found then
        raise exception
            'Periode cuti ini sudah pernah dikonversi menjadi OS (%).',
            v_converted_recall;
    end if;

    if p_source_trf_id is not null then
        select t.*
        into v_source_trf
        from public.trfs t
        where t.id = p_source_trf_id;

        if not found then
            raise exception 'Source TRF tidak ditemukan.';
        end if;

        if v_source_trf.employee_id <> p_employee_id then
            raise exception
                'Source TRF tidak dimiliki oleh employee yang dipilih.';
        end if;

        if v_source_trf.status in ('REJECTED', 'NEEDS_REVISION') then
            raise exception
                'Source TRF berstatus % dan tidak dapat digunakan.',
                v_source_trf.status;
        end if;
    end if;

    insert into public.early_recall_requests (
        employee_id,
        department,
        source_trf_id,
        requested_by_user_id,
        request_source_role,
        approved_leave_start,
        approved_leave_end,
        proposed_return_date,
        reason,
        remarks,
        status
    )
    values (
        v_employee.id,
        v_employee.department,
        p_source_trf_id,
        v_actor.id,
        v_actor.role,
        p_approved_leave_start,
        p_approved_leave_end,
        p_proposed_return_date,
        trim(p_reason),
        nullif(trim(coalesce(p_remarks, '')), ''),
        'DRAFT'
    )
    returning *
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
        null,
        'DRAFT',
        'USER',
        v_actor.id,
        v_actor.role,
        'Early Recall draft created.',
        jsonb_build_object(
            'employee_id', v_employee.id,
            'employee_code', v_employee.employee_code,
            'approved_leave_start', v_recall.approved_leave_start,
            'approved_leave_end', v_recall.approved_leave_end,
            'proposed_return_date', v_recall.proposed_return_date,
            'source_trf_id', v_recall.source_trf_id
        )
    );

    return query
    select
        v_recall.id,
        v_recall.recall_number,
        v_recall.status,
        v_recall.approved_leave_days,
        v_recall.estimated_leave_days_used,
        v_recall.estimated_unused_leave_days;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_early_recall_request(p_actor_user_id uuid, p_early_recall_id uuid, p_approved_leave_start date, p_approved_leave_end date, p_proposed_return_date date, p_reason text, p_source_trf_id uuid DEFAULT NULL::uuid, p_remarks text DEFAULT NULL::text)
 RETURNS TABLE(early_recall_id uuid, recall_number text, recall_status text, approved_leave_days integer, estimated_leave_days_used integer, estimated_unused_leave_days integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_actor public.users%rowtype;
    v_recall public.early_recall_requests%rowtype;
    v_lock_employee_id uuid;
    v_source_trf public.trfs%rowtype;
    v_old jsonb;
    v_converted_recall text;
begin
    select u.*
    into v_actor
    from public.users u
    where u.id = p_actor_user_id
      and coalesce(u.is_active, true) = true;

    if not found then
        raise exception 'Actor user tidak ditemukan atau tidak aktif.';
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

    if v_recall.status not in ('DRAFT', 'NEEDS_REVISION') then
        raise exception
            'Early Recall berstatus % dan tidak dapat diedit.',
            v_recall.status;
    end if;

    if v_actor.role not in ('HOD', 'PM', 'SUPER_ADMIN') then
        raise exception
            'Role % tidak diizinkan mengedit Early Recall.',
            v_actor.role;
    end if;

    if (
        v_actor.role = 'HOD'
        and (
            public.normalize_department(v_actor.department) = ''
            or public.normalize_department(v_actor.department) <> public.normalize_department(v_recall.department)
        )
    ) then
        raise exception
            'HOD hanya dapat mengedit Early Recall department sendiri.';
    end if;

    if p_approved_leave_end < p_approved_leave_start then
        raise exception 'Periode approved leave tidak valid.';
    end if;

    if (
        p_proposed_return_date <= p_approved_leave_start
        or p_proposed_return_date > p_approved_leave_end
    ) then
        raise exception 'Proposed Return Date tidak valid.';
    end if;

    if p_reason is null or trim(p_reason) = '' then
        raise exception 'Reason for Recall wajib diisi.';
    end if;

    -- #13: a leave period that was already converted into OS cannot be recalled again.
    select er.recall_number
    into v_converted_recall
    from public.early_recall_requests er
    where er.employee_id = v_recall.employee_id
      and er.status = 'OS_GENERATED'
      and daterange(er.approved_leave_start, er.approved_leave_end, '[]')
          && daterange(p_approved_leave_start, p_approved_leave_end, '[]')
    order by er.created_at
    limit 1;

    if found then
        raise exception
            'Periode cuti ini sudah pernah dikonversi menjadi OS (%).',
            v_converted_recall;
    end if;

    if p_source_trf_id is not null then
        select t.*
        into v_source_trf
        from public.trfs t
        where t.id = p_source_trf_id;

        if not found then
            raise exception 'Source TRF tidak ditemukan.';
        end if;

        if v_source_trf.employee_id <> v_recall.employee_id then
            raise exception
                'Source TRF tidak dimiliki oleh employee Early Recall.';
        end if;

        if v_source_trf.status in ('REJECTED', 'NEEDS_REVISION') then
            raise exception
                'Source TRF berstatus % dan tidak dapat digunakan.',
                v_source_trf.status;
        end if;
    end if;

    v_old := jsonb_build_object(
        'approved_leave_start', v_recall.approved_leave_start,
        'approved_leave_end', v_recall.approved_leave_end,
        'proposed_return_date', v_recall.proposed_return_date,
        'reason', v_recall.reason,
        'remarks', v_recall.remarks,
        'source_trf_id', v_recall.source_trf_id
    );

    update public.early_recall_requests er
    set
        approved_leave_start = p_approved_leave_start,
        approved_leave_end = p_approved_leave_end,
        proposed_return_date = p_proposed_return_date,
        reason = trim(p_reason),
        remarks = nullif(trim(coalesce(p_remarks, '')), ''),
        source_trf_id = p_source_trf_id,

        -- Revisi wajib melalui validasi HR ulang.
        hr_validated_by_user_id = null,
        hr_validated_at = null,
        hr_validation_remarks = null,
        pm_approved_by_user_id = null,
        pm_approved_at = null,
        pm_approval_remarks = null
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
        v_recall.status,
        v_recall.status,
        'USER',
        v_actor.id,
        v_actor.role,
        'Early Recall data updated.',
        jsonb_build_object(
            'event', 'DATA_UPDATED',
            'old_values', v_old,
            'new_values', jsonb_build_object(
                'approved_leave_start', v_recall.approved_leave_start,
                'approved_leave_end', v_recall.approved_leave_end,
                'proposed_return_date', v_recall.proposed_return_date,
                'reason', v_recall.reason,
                'remarks', v_recall.remarks,
                'source_trf_id', v_recall.source_trf_id
            )
        )
    );

    return query
    select
        v_recall.id,
        v_recall.recall_number,
        v_recall.status,
        v_recall.approved_leave_days,
        v_recall.estimated_leave_days_used,
        v_recall.estimated_unused_leave_days;
end;
$function$;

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

CREATE OR REPLACE FUNCTION public.generate_early_recall_os(p_early_recall_id uuid)
 RETURNS TABLE(early_recall_id uuid, recall_number text, employee_id uuid, os_ledger_id uuid, os_number text, os_generated_days integer, cycle_number smallint, os_status text, already_generated boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_recall public.early_recall_requests%rowtype;
    v_lock_employee_id uuid;
    v_converted_recall text;
    v_ledger public.employee_os_ledger%rowtype;
begin
    -- --------------------------------------------------------
    -- 1. Ambil dan kunci data Early Recall.
    -- FOR UPDATE mencegah dua proses membentuk OS bersamaan.
    -- --------------------------------------------------------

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
        raise exception
            'Early Recall dengan ID % tidak ditemukan.',
            p_early_recall_id
        using errcode = 'P0002';
    end if;


    -- --------------------------------------------------------
    -- 2. Idempotency.
    -- Jika OS sudah pernah dibuat, kembalikan bucket existing.
    -- --------------------------------------------------------

    if (
        v_recall.status = 'OS_GENERATED'
        and v_recall.os_ledger_id is not null
    ) then
        select os.*
        into v_ledger
        from public.employee_os_ledger os
        where os.id = v_recall.os_ledger_id;

        if not found then
            raise exception
                'Early Recall % berstatus OS_GENERATED tetapi OS Ledger tidak ditemukan.',
                v_recall.recall_number;
        end if;

        return query
        select
            v_recall.id,
            v_recall.recall_number,
            v_recall.employee_id,
            v_ledger.id,
            v_ledger.os_number,
            v_recall.os_generated_days,
            v_ledger.cycle_number,
            v_ledger.status,
            true;

        return;
    end if;


    -- --------------------------------------------------------
    -- 3. Validasi status workflow.
    -- --------------------------------------------------------

    if v_recall.status <> 'RETURNED_TO_SITE' then
        raise exception
            'Early Recall % belum berstatus RETURNED_TO_SITE. Status saat ini: %.',
            v_recall.recall_number,
            v_recall.status;
    end if;


    select er.recall_number into v_converted_recall
    from public.early_recall_requests er
    where er.employee_id = v_recall.employee_id and er.id <> v_recall.id
      and er.status = 'OS_GENERATED'
      and daterange(er.approved_leave_start, er.approved_leave_end, '[]')
        && daterange(v_recall.approved_leave_start, v_recall.approved_leave_end, '[]')
    order by er.created_at limit 1;
    if found then
        raise exception 'Periode cuti ini sudah pernah dikonversi menjadi OS (%).', v_converted_recall
          using errcode = '55000';
    end if;

    -- --------------------------------------------------------
    -- 4. Validasi HR.
    -- --------------------------------------------------------

    if (
        v_recall.hr_validated_by_user_id is null
        or v_recall.hr_validated_at is null
    ) then
        raise exception
            'Early Recall % belum divalidasi oleh HR.',
            v_recall.recall_number;
    end if;


    -- --------------------------------------------------------
    -- 5. Validasi PM.
    -- --------------------------------------------------------

    if (
        v_recall.pm_approved_by_user_id is null
        or v_recall.pm_approved_at is null
    ) then
        raise exception
            'Early Recall % belum disetujui oleh PM.',
            v_recall.recall_number;
    end if;


    -- --------------------------------------------------------
    -- 6. Validasi Actual Return.
    -- --------------------------------------------------------

    if v_recall.actual_return_date is null then
        raise exception
            'Actual Return Date Early Recall % belum diisi.',
            v_recall.recall_number;
    end if;

    if (
        v_recall.actual_return_confirmed_by_user_id is null
        or v_recall.actual_return_confirmed_at is null
    ) then
        raise exception
            'Actual Return Early Recall % belum dikonfirmasi.',
            v_recall.recall_number;
    end if;


    -- --------------------------------------------------------
    -- 7. Validasi sisa cuti.
    -- --------------------------------------------------------

    if (
        v_recall.unused_leave_days is null
        or v_recall.unused_leave_days <= 0
    ) then
        raise exception
            'Early Recall % tidak memiliki sisa cuti yang dapat dikonversi menjadi OS.',
            v_recall.recall_number;
    end if;


    -- --------------------------------------------------------
    -- 8. Guard terhadap ledger existing yang tidak sinkron.
    -- --------------------------------------------------------

    if exists (
        select 1
        from public.employee_os_ledger os
        where os.early_recall_id = v_recall.id
    ) then
        raise exception
            'OS Ledger untuk Early Recall % sudah tersedia tetapi belum terhubung dengan benar.',
            v_recall.recall_number;
    end if;


    -- --------------------------------------------------------
    -- 9. Bentuk OS Ledger.
    -- Early Recall menggunakan konversi 1:1.
    -- --------------------------------------------------------

    insert into public.employee_os_ledger (
        employee_id,
        source_type,
        early_recall_id,
        source_reference,
        generated_date,
        original_days,
        remaining_days,
        expired_days,
        cancelled_days,
        cycle_number,
        status,
        created_by_type,
        created_by_user_id,
        remarks,
        source_metadata
    )
    values (
        v_recall.employee_id,
        'EARLY_RECALL',
        v_recall.id,
        v_recall.recall_number,
        v_recall.actual_return_date,
        v_recall.unused_leave_days,
        v_recall.unused_leave_days,
        0,
        0,
        0,
        'AVAILABLE',
        'SYSTEM',
        null,
        'OS generated automatically from Early Recall.',
        jsonb_build_object(
            'recall_number',
            v_recall.recall_number,
            'approved_leave_start',
            v_recall.approved_leave_start,
            'approved_leave_end',
            v_recall.approved_leave_end,
            'approved_leave_days',
            v_recall.approved_leave_days,
            'actual_return_date',
            v_recall.actual_return_date,
            'actual_leave_days_used',
            v_recall.actual_leave_days_used,
            'unused_leave_days',
            v_recall.unused_leave_days,
            'conversion_rule',
            'EARLY_RECALL_1_TO_1'
        )
    )
    returning *
    into v_ledger;


    -- --------------------------------------------------------
    -- 10. Update Early Recall.
    -- --------------------------------------------------------

    update public.early_recall_requests er
    set
        os_ledger_id = v_ledger.id,
        os_generated_days = v_recall.unused_leave_days,
        os_generated_at = now(),
        status = 'OS_GENERATED'
    where er.id = v_recall.id
      and er.status = v_recall.status
    returning er.*
    into v_recall;


    -- --------------------------------------------------------
    -- 11. Catat audit history.
    -- --------------------------------------------------------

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
        'RETURNED_TO_SITE',
        'OS_GENERATED',
        'SYSTEM',
        null,
        'SYSTEM',
        'OS Early Recall generated automatically.',
        jsonb_build_object(
            'os_ledger_id',
            v_ledger.id,
            'os_number',
            v_ledger.os_number,
            'os_generated_days',
            v_recall.os_generated_days,
            'cycle_number',
            v_ledger.cycle_number,
            'source_type',
            v_ledger.source_type,
            'actual_return_confirmed_by_user_id',
            v_recall.actual_return_confirmed_by_user_id,
            'actual_return_confirmed_at',
            v_recall.actual_return_confirmed_at
        )
    );


    -- --------------------------------------------------------
    -- 12. Return hasil.
    -- --------------------------------------------------------

    return query
    select
        v_recall.id,
        v_recall.recall_number,
        v_recall.employee_id,
        v_ledger.id,
        v_ledger.os_number,
        v_recall.os_generated_days,
        v_ledger.cycle_number,
        v_ledger.status,
        false;
end;
$function$;
