-- D20 approver logins (<employee_code>.<role>) belong to that employee: deactivation revokes them too.
-- Reactivation still enables only the primary account.
CREATE OR REPLACE FUNCTION public.set_employee_management_active(p_actor_user_id uuid, p_operation_key text, p_employee_id uuid, p_is_active boolean, p_remarks text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_employee public.employees%rowtype;
    v_user public.users%rowtype;
    v_linked_user_ids uuid[];
    v_existing_audit public.employee_management_audit%rowtype;

    v_operation_key text := nullif(btrim(p_operation_key), '');
    v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');

    v_active_trf_count integer;
    v_before jsonb;
    v_result jsonb;
begin
    perform 1
    from public.require_roster_os_actor(
        p_actor_user_id,
        array['HR', 'SUPER_ADMIN']::text[]
    );

    if v_operation_key is null then
        raise exception 'Operation key wajib diisi.'
        using errcode = '22023';
    end if;

    if p_employee_id is null
       or p_is_active is null
       or v_remarks is null then
        raise exception
            'Employee, status aktif, dan remarks wajib diisi.'
        using errcode = '22023';
    end if;

    select audit_row.*
    into v_existing_audit
    from public.employee_management_audit audit_row
    where audit_row.operation_key = v_operation_key
      and audit_row.action = 'SET_ACTIVE';

    if found then
        return v_existing_audit.after_data
            || jsonb_build_object('idempotent', true);
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(
            'EMPLOYEE_ACTIVE:' || p_employee_id::text,
            0
        )
    );

    select e.*
    into strict v_employee
    from public.employees e
    where e.id = p_employee_id
    for update;

    -- Lock mapped accounts in a stable order; role changes must not leave an active login behind.
    perform 1 from public.users u
    where u.employee_id = v_employee.id
         or u.id = v_employee.user_id
         or (u.role = 'EMPLOYEE' and u.username = v_employee.employee_code)
         or u.username like v_employee.employee_code || '.%'
    order by u.id for update;

    select array_agg(u.id order by u.id) into v_linked_user_ids
    from public.users u where u.employee_id = v_employee.id
         or u.id = v_employee.user_id
         or (u.role = 'EMPLOYEE' and u.username = v_employee.employee_code)
         or u.username like v_employee.employee_code || '.%';

    select u.*
    into v_user
    from public.users u
    where u.employee_id = v_employee.id
         or u.id = v_employee.user_id
         or (u.role = 'EMPLOYEE' and u.username = v_employee.employee_code)
         or u.username like v_employee.employee_code || '.%'
    order by
        case
            when u.id = v_employee.user_id then 0
            when u.employee_id = v_employee.id then 1
            else 2
        end,
        u.id
    limit 1
    for update;

    if not found and p_is_active then
        raise exception
            'Akun login EMPLOYEE untuk % tidak ditemukan.',
            v_employee.employee_code
        using errcode = 'P0002';
    end if;

    if p_is_active = false then
        select count(*)
        into v_active_trf_count
        from public.trfs trf
        where trf.employee_id = v_employee.id
          and trf.status not in (
                'GA_PROCESSED',
                'REJECTED',
                'CANCELLED'
          );

        if v_active_trf_count > 0 then
            raise exception
                'Employee memiliki % TRF aktif. Selesaikan atau batalkan TRF terlebih dahulu.',
                v_active_trf_count
            using errcode = '55000';
        end if;
    end if;

    v_before := jsonb_build_object(
        'employee_is_active', v_employee.is_active,
        'user_is_active', v_user.is_active,
        'remarks', v_remarks
    );

    update public.employees
    set is_active = p_is_active
    where id = v_employee.id
    returning *
    into v_employee;

    update public.users
    set is_active = p_is_active
    where id = any(case when p_is_active then array[v_user.id] else v_linked_user_ids end);

    select u.* into v_user from public.users u where u.id = v_user.id;

    if p_is_active = false then
        update public.app_sessions
        set
            revoked_at = now(),
            revoke_reason = 'ACCOUNT_INACTIVE',
            updated_at = now()
        where user_id = any(v_linked_user_ids)
          and revoked_at is null;
    end if;

    v_result := jsonb_build_object(
        'idempotent', false,
        'employee_id', v_employee.id,
        'employee_code', v_employee.employee_code,
        'employee_is_active', v_employee.is_active,
        'user_id', v_user.id,
        'user_is_active', v_user.is_active,
        'linked_user_ids', v_linked_user_ids,
        'remarks', v_remarks
    );

    insert into public.employee_management_audit (
        operation_key,
        action,
        employee_id,
        employee_code_snapshot,
        actor_user_id,
        before_data,
        after_data
    )
    values (
        v_operation_key,
        'SET_ACTIVE',
        v_employee.id,
        v_employee.employee_code,
        p_actor_user_id,
        v_before,
        v_result
    );

    return v_result;
end;
$function$;

-- An HR reset also resets the approver logins of that employee.
CREATE OR REPLACE FUNCTION public.reset_employee_temporary_password(p_actor_user_id uuid, p_operation_key text, p_employee_id uuid, p_password_hash text, p_remarks text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_employee public.employees%rowtype;
    v_user public.users%rowtype;
    v_existing_audit public.employee_management_audit%rowtype;

    v_operation_key text := nullif(btrim(p_operation_key), '');
    v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');

    v_before jsonb;
    v_result jsonb;
begin
    perform 1
    from public.require_roster_os_actor(
        p_actor_user_id,
        array['HR', 'SUPER_ADMIN']::text[]
    );

    if v_operation_key is null
       or p_employee_id is null
       or p_password_hash is null
       or length(btrim(p_password_hash)) < 20
       or v_remarks is null then
        raise exception
            'Employee, password hash, operation key, dan remarks wajib valid.'
        using errcode = '22023';
    end if;

    select audit_row.*
    into v_existing_audit
    from public.employee_management_audit audit_row
    where audit_row.operation_key = v_operation_key
      and audit_row.action = 'RESET_PASSWORD';

    if found then
        return v_existing_audit.after_data
            || jsonb_build_object('idempotent', true);
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(
            'EMPLOYEE_PASSWORD:' || p_employee_id::text,
            0
        )
    );

    select e.*
    into strict v_employee
    from public.employees e
    where e.id = p_employee_id;

    select u.*
    into v_user
    from public.users u
    where u.role = 'EMPLOYEE'
      and (
            u.employee_id = v_employee.id
         or u.id = v_employee.user_id
         or u.username = v_employee.employee_code
      )
    order by
        case
            when u.employee_id = v_employee.id then 0
            when u.id = v_employee.user_id then 1
            else 2
        end,
        u.id
    limit 1
    for update;

    if not found then
        raise exception
            'Akun login EMPLOYEE untuk % tidak ditemukan.',
            v_employee.employee_code
        using errcode = 'P0002';
    end if;

    v_before := jsonb_build_object(
        'must_change_password', v_user.must_change_password,
        'active_session_count',
            (
                select count(*)
                from public.app_sessions s
                where s.user_id = v_user.id
                  and s.revoked_at is null
            )
    );

    update public.users
    set
        password_hash = p_password_hash,
        must_change_password = true
    where id = v_user.id
    returning *
    into v_user;

    update public.app_sessions
    set
        revoked_at = now(),
        revoke_reason = 'PASSWORD_RESET_BY_HR',
        updated_at = now()
    where user_id = v_user.id
      and revoked_at is null;

    -- D20: the employee's approver logins (<employee_code>.<role>) get the same temporary password.
    update public.users
    set
        password_hash = p_password_hash,
        must_change_password = true
    where username like v_employee.employee_code || '.%';

    update public.app_sessions
    set
        revoked_at = now(),
        revoke_reason = 'PASSWORD_RESET_BY_HR',
        updated_at = now()
    where user_id in (select id from public.users where username like v_employee.employee_code || '.%')
      and revoked_at is null;

    v_result := jsonb_build_object(
        'idempotent', false,
        'employee_id', v_employee.id,
        'employee_code', v_employee.employee_code,
        'user_id', v_user.id,
        'username', v_user.username,
        'must_change_password',
            v_user.must_change_password,
        'all_previous_sessions_revoked', true,
        'remarks', v_remarks
    );

    insert into public.employee_management_audit (
        operation_key,
        action,
        employee_id,
        employee_code_snapshot,
        actor_user_id,
        before_data,
        after_data
    )
    values (
        v_operation_key,
        'RESET_PASSWORD',
        v_employee.id,
        v_employee.employee_code,
        p_actor_user_id,
        v_before,
        v_result
    );

    return v_result;
end;
$function$;
