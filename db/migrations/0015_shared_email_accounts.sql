-- Owner request (2026-11-28): one email address may serve several accounts, e.g. a shared
-- department mailbox or one person with an employee and an admin account. Usernames stay
-- unique and remain the login identifier; nothing in the app looks accounts up by email.
ALTER TABLE public.users DROP CONSTRAINT users_email_key;
CREATE INDEX users_email_lower_idx ON public.users (lower(email));

-- The two Employee Management routines below are the 0006 versions with only their
-- "Email % sudah digunakan" check removed; everything else is unchanged.
CREATE OR REPLACE FUNCTION public.create_employee_onboarding(p_actor_user_id uuid, p_operation_key text, p_employee_code text, p_employee_name text, p_employee_type text, p_email text, p_phone text, p_department text, p_section text, p_job_title text, p_join_date date, p_point_of_hire text, p_roster_code text, p_site_location_id uuid, p_planned_d1 date, p_password_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_actor_role text;

    v_employee public.employees%rowtype;
    v_user public.users%rowtype;
    v_roster public.roster_patterns%rowtype;
    v_site public.locations%rowtype;
    v_assignment public.employee_roster_assignments%rowtype;
    v_cycle public.employee_site_cycles%rowtype;

    v_existing_audit public.employee_management_audit%rowtype;

    v_operation_key text := nullif(btrim(p_operation_key), '');
    v_employee_code text := btrim(coalesce(p_employee_code, ''));
    v_employee_name text := btrim(coalesce(p_employee_name, ''));
    v_employee_type text := upper(btrim(coalesce(p_employee_type, '')));
    v_email text := public.normalize_department(coalesce(p_email, ''));
    v_phone text := btrim(coalesce(p_phone, ''));
    v_department text := btrim(coalesce(p_department, ''));
    v_section text := nullif(btrim(coalesce(p_section, '')), '');
    v_job_title text := btrim(coalesce(p_job_title, ''));
    v_point_of_hire text :=
        nullif(btrim(coalesce(p_point_of_hire, '')), '');

    v_result jsonb;
begin
    select actor.actor_role
    into v_actor_role
    from public.require_roster_os_actor(
        p_actor_user_id,
        array['HR', 'SUPER_ADMIN']::text[]
    ) actor;

    if v_operation_key is null
       or length(v_operation_key) > 200 then
        raise exception
            'Operation key wajib diisi dan maksimal 200 karakter.'
        using errcode = '22023';
    end if;

    select audit_row.*
    into v_existing_audit
    from public.employee_management_audit audit_row
    where audit_row.operation_key = v_operation_key
      and audit_row.action = 'CREATE';

    if found then
        return v_existing_audit.after_data
            || jsonb_build_object('idempotent', true);
    end if;

    if v_employee_code !~ '^[0-9]{7}$' then
        raise exception
            'Employee ID wajib tepat 7 digit angka.'
        using errcode = '22023';
    end if;

    if v_employee_name = '' then
        raise exception 'Nama employee wajib diisi.'
        using errcode = '22023';
    end if;

    if v_employee_type not in ('EMPLOYEE', 'VISITOR') then
        raise exception
            'Employee Type harus EMPLOYEE atau VISITOR.'
        using errcode = '22023';
    end if;

    if v_email = ''
       or v_email !~
          '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
        raise exception 'Email employee tidak valid.'
        using errcode = '22023';
    end if;

    if length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 8 then
        raise exception
            'Nomor WhatsApp wajib diisi dan minimal 8 digit.'
        using errcode = '22023';
    end if;

    if v_department = '' then
        raise exception 'Department wajib dipilih.'
        using errcode = '22023';
    end if;

    if v_job_title = '' then
        raise exception 'Job Title wajib diisi.'
        using errcode = '22023';
    end if;

    if p_join_date is null then
        raise exception 'Date of Hire wajib diisi.'
        using errcode = '22023';
    end if;

    if p_planned_d1 is null then
        raise exception 'D1 wajib diisi.'
        using errcode = '22023';
    end if;

    if p_site_location_id is null then
        raise exception 'Site wajib dipilih.'
        using errcode = '22023';
    end if;

    if p_password_hash is null
       or length(btrim(p_password_hash)) < 20 then
        raise exception 'Password hash tidak valid.'
        using errcode = '22023';
    end if;

    if not exists (
        select 1
        from public.reference_master rm
        where rm.category = 'DEPARTMENT'
          and coalesce(rm.is_active, true) = true
          and public.normalize_department(rm.name) = public.normalize_department(v_department)
    ) then
        raise exception
            'Department % tidak tersedia pada master data.',
            v_department
        using errcode = '22023';
    end if;

    select roster_row.*
    into strict v_roster
    from public.roster_patterns roster_row
    where roster_row.code = p_roster_code
      and roster_row.code in (
            '4:2', '5:2', '6:2', '8:2', '10:2'
      )
      and coalesce(roster_row.is_active, true) = true;

    select site_row.*
    into strict v_site
    from public.locations site_row
    where site_row.id = p_site_location_id
      and site_row.type = 'SITE'
      and coalesce(site_row.is_active, true) = true;

    perform pg_advisory_xact_lock(
        hashtextextended(
            'EMPLOYEE_ONBOARDING:' || v_employee_code,
            0
        )
    );

    if exists (
        select 1
        from public.employees e
        where e.employee_code = v_employee_code
    ) then
        raise exception
            'Employee ID % sudah terdaftar.',
            v_employee_code
        using errcode = '23505';
    end if;

    if exists (
        select 1
        from public.users u
        where lower(u.username) = lower(v_employee_code)
    ) then
        raise exception
            'Username % sudah digunakan.',
            v_employee_code
        using errcode = '23505';
    end if;

    insert into public.employees (
        employee_code,
        employee_name,
        employee_type,
        email,
        phone,
        department,
        section,
        job_title,
        join_date,
        point_of_hire,
        is_active
    )
    values (
        v_employee_code,
        v_employee_name,
        v_employee_type,
        v_email,
        v_phone,
        v_department,
        coalesce(v_section, ''),
        v_job_title,
        p_join_date,
        coalesce(v_point_of_hire, ''),
        true
    )
    returning *
    into v_employee;

    insert into public.users (
        username,
        email,
        role,
        employee_id,
        department,
        password_hash,
        must_change_password,
        is_active
    )
    values (
        v_employee_code,
        v_email,
        'EMPLOYEE',
        v_employee.id,
        v_department,
        p_password_hash,
        true,
        true
    )
    returning *
    into v_user;

    update public.employees
    set user_id = v_user.id
    where id = v_employee.id
    returning *
    into v_employee;

    insert into public.employee_roster_assignments (
        employee_id,
        roster_pattern_id,
        effective_from,
        effective_to,
        source_type,
        source_reference,
        assigned_by_user_id,
        remarks
    )
    values (
        v_employee.id,
        v_roster.id,
        p_planned_d1,
        null,
        'HR_MANUAL',
        v_operation_key,
        p_actor_user_id,
        format(
            'Employee onboarding. Roster %s; site %s; planned D1 %s.',
            v_roster.code,
            v_site.name,
            p_planned_d1
        )
    )
    returning *
    into v_assignment;

    insert into public.employee_site_cycles (
        employee_id,
        roster_assignment_id,
        site_location_id,
        cycle_number,

        planned_site_in,
        planned_site_out,
        planned_leave_start,
        planned_leave_end,

        actual_site_in,
        actual_site_out,
        actual_leave_start,
        actual_leave_end,

        site_in_trf_id,
        site_out_trf_id,

        status,
        source_type,
        source_reference,
        created_by_user_id,
        remarks
    )
    values (
        v_employee.id,
        v_assignment.id,
        v_site.id,
        1,

        p_planned_d1,
        p_planned_d1 + v_roster.site_days,
        p_planned_d1 + v_roster.site_days,
        p_planned_d1
            + v_roster.site_days
            + v_roster.leave_days
            - 1,

        null,
        null,
        null,
        null,

        null,
        null,

        'PLANNED',
        'HR_MANUAL',
        v_operation_key,
        p_actor_user_id,
        'Created through Employee Onboarding. Actual Site In requires separate confirmation.'
    )
    returning *
    into v_cycle;

    v_result := jsonb_build_object(
        'idempotent', false,
        'employee',
            jsonb_build_object(
                'id', v_employee.id,
                'employee_code', v_employee.employee_code,
                'employee_name', v_employee.employee_name,
                'employee_type', v_employee.employee_type,
                'email', v_employee.email,
                'phone', v_employee.phone,
                'department', v_employee.department,
                'section', v_employee.section,
                'job_title', v_employee.job_title,
                'join_date', v_employee.join_date,
                'point_of_hire', v_employee.point_of_hire,
                'is_active', v_employee.is_active
            ),
        'user',
            jsonb_build_object(
                'id', v_user.id,
                'username', v_user.username,
                'email', v_user.email,
                'role', v_user.role,
                'is_active', v_user.is_active,
                'must_change_password',
                    v_user.must_change_password
            ),
        'roster_assignment',
            jsonb_build_object(
                'id', v_assignment.id,
                'roster_code', v_roster.code,
                'effective_from', v_assignment.effective_from,
                'effective_to', v_assignment.effective_to
            ),
        'site_cycle',
            jsonb_build_object(
                'id', v_cycle.id,
                'cycle_number', v_cycle.cycle_number,
                'status', v_cycle.status,
                'site_location_id', v_cycle.site_location_id,
                'site_name', v_site.name,
                'planned_site_in', v_cycle.planned_site_in,
                'planned_site_out', v_cycle.planned_site_out,
                'planned_leave_start',
                    v_cycle.planned_leave_start,
                'planned_leave_end',
                    v_cycle.planned_leave_end,
                'actual_site_in', v_cycle.actual_site_in
            ),
        'os_generated', false,
        'actual_movement_confirmed', false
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
        'CREATE',
        v_employee.id,
        v_employee.employee_code,
        p_actor_user_id,
        null,
        v_result
    );

    return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_employee_management(p_actor_user_id uuid, p_operation_key text, p_employee_id uuid, p_employee_name text, p_employee_type text, p_email text, p_phone text, p_department text, p_section text, p_job_title text, p_join_date date, p_point_of_hire text, p_roster_code text, p_site_location_id uuid, p_planned_d1 date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_employee public.employees%rowtype;
    v_user public.users%rowtype;
    v_roster public.roster_patterns%rowtype;
    v_site public.locations%rowtype;
    v_assignment public.employee_roster_assignments%rowtype;
    v_cycle public.employee_site_cycles%rowtype;

    v_existing_audit public.employee_management_audit%rowtype;

    v_operation_key text := nullif(btrim(p_operation_key), '');
    v_employee_name text := btrim(coalesce(p_employee_name, ''));
    v_employee_type text := upper(btrim(coalesce(p_employee_type, '')));
    v_email text := public.normalize_department(coalesce(p_email, ''));
    v_phone text := btrim(coalesce(p_phone, ''));
    v_department text := btrim(coalesce(p_department, ''));
    v_section text := nullif(btrim(coalesce(p_section, '')), '');
    v_job_title text := btrim(coalesce(p_job_title, ''));
    v_point_of_hire text :=
        nullif(btrim(coalesce(p_point_of_hire, '')), '');

    v_schedule_editable boolean;
    v_schedule_changed boolean;
    v_cycle_number integer;

    v_before jsonb;
    v_result jsonb;
begin
    perform 1
    from public.require_roster_os_actor(
        p_actor_user_id,
        array['HR', 'SUPER_ADMIN']::text[]
    );

    if v_operation_key is null
       or length(v_operation_key) > 200 then
        raise exception
            'Operation key wajib diisi dan maksimal 200 karakter.'
        using errcode = '22023';
    end if;

    select audit_row.*
    into v_existing_audit
    from public.employee_management_audit audit_row
    where audit_row.operation_key = v_operation_key
      and audit_row.action = 'UPDATE';

    if found then
        return v_existing_audit.after_data
            || jsonb_build_object('idempotent', true);
    end if;

    if p_employee_id is null then
        raise exception 'Employee wajib dipilih.'
        using errcode = '22023';
    end if;

    if v_employee_name = ''
       or v_employee_type not in ('EMPLOYEE', 'VISITOR')
       or v_email = ''
       or v_email !~
          '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
       or length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 8
       or v_department = ''
       or v_job_title = ''
       or p_join_date is null
       or p_site_location_id is null
       or p_planned_d1 is null then
        raise exception
            'Nama, Employee Type, Email, WhatsApp, Department, Job Title, Date of Hire, Roster, Site, dan D1 wajib valid.'
        using errcode = '22023';
    end if;

    if not exists (
        select 1
        from public.reference_master rm
        where rm.category = 'DEPARTMENT'
          and coalesce(rm.is_active, true) = true
          and public.normalize_department(rm.name) = public.normalize_department(v_department)
    ) then
        raise exception
            'Department % tidak tersedia pada master data.',
            v_department
        using errcode = '22023';
    end if;

    select roster_row.*
    into strict v_roster
    from public.roster_patterns roster_row
    where roster_row.code = p_roster_code
      and roster_row.code in (
            '4:2', '5:2', '6:2', '8:2', '10:2'
      )
      and coalesce(roster_row.is_active, true) = true;

    select site_row.*
    into strict v_site
    from public.locations site_row
    where site_row.id = p_site_location_id
      and site_row.type = 'SITE'
      and coalesce(site_row.is_active, true) = true;

    perform pg_advisory_xact_lock(
        hashtextextended(
            'EMPLOYEE_MANAGEMENT:' || p_employee_id::text,
            0
        )
    );

    select e.*
    into strict v_employee
    from public.employees e
    where e.id = p_employee_id
    for update;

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

    select a.*
    into v_assignment
    from public.employee_roster_assignments a
    where a.employee_id = v_employee.id
      and a.effective_to is null
    order by
        a.effective_from desc,
        a.created_at desc,
        a.id desc
    limit 1
    for update;

    select c.*
    into v_cycle
    from public.employee_site_cycles c
    where c.employee_id = v_employee.id
      and c.status in (
            'PLANNED',
            'ON_SITE',
            'TRAVEL_OUT_PENDING',
            'ON_LEAVE'
      )
    order by
        c.cycle_number desc,
        c.created_at desc,
        c.id desc
    limit 1
    for update;

    v_schedule_editable :=
        v_cycle.id is null
        or (
            v_cycle.status = 'PLANNED'
            and v_cycle.actual_site_in is null
            and v_cycle.actual_site_out is null
            and v_cycle.actual_leave_start is null
            and v_cycle.actual_leave_end is null
        );

    v_schedule_changed :=
        (
            v_assignment.id is null
            or v_assignment.roster_pattern_id <> v_roster.id
        )
        or (
            v_cycle.id is null
            and (
                v_assignment.id is null
                or v_assignment.effective_from <> p_planned_d1
            )
        )
        or (
            v_cycle.id is not null
            and (
                v_cycle.site_location_id <> v_site.id
                or v_cycle.planned_site_in <> p_planned_d1
            )
        );

    if not v_schedule_editable
       and v_schedule_changed then
        raise exception
            'Roster, Site, atau D1 tidak dapat diubah karena cycle sudah memiliki actual movement.'
        using errcode = '55000';
    end if;

    v_before := jsonb_build_object(
        'employee', to_jsonb(v_employee),
        'user',
            jsonb_build_object(
                'id', v_user.id,
                'username', v_user.username,
                'email', v_user.email,
                'role', v_user.role,
                'department', v_user.department,
                'is_active', v_user.is_active,
                'must_change_password',
                    v_user.must_change_password
            ),
        'roster_assignment',
            case
                when v_assignment.id is null then null
                else to_jsonb(v_assignment)
            end,
        'site_cycle',
            case
                when v_cycle.id is null then null
                else to_jsonb(v_cycle)
            end
    );

    update public.employees
    set
        employee_name = v_employee_name,
        employee_type = v_employee_type,
        email = v_email,
        phone = v_phone,
        department = v_department,
        section = coalesce(v_section, ''),
        job_title = v_job_title,
        join_date = p_join_date,
        point_of_hire = coalesce(v_point_of_hire, '')
    where id = v_employee.id
    returning *
    into v_employee;

    update public.users
    set
        email = v_email,
        department = v_department
    where id = v_user.id
    returning *
    into v_user;

    if v_assignment.id is null then
        insert into public.employee_roster_assignments (
            employee_id,
            roster_pattern_id,
            effective_from,
            effective_to,
            source_type,
            source_reference,
            assigned_by_user_id,
            remarks
        )
        values (
            v_employee.id,
            v_roster.id,
            p_planned_d1,
            null,
            'HR_MANUAL',
            v_operation_key,
            p_actor_user_id,
            'Roster assigned through Employee Management.'
        )
        returning *
        into v_assignment;
    elsif v_schedule_editable then
        update public.employee_roster_assignments
        set
            roster_pattern_id = v_roster.id,
            effective_from = p_planned_d1,
            assigned_by_user_id = p_actor_user_id,
            source_type = 'HR_MANUAL',
            source_reference = v_operation_key,
            remarks = 'Roster updated through Employee Management.'
        where id = v_assignment.id
        returning *
        into v_assignment;
    end if;

    if v_cycle.id is null then
        select coalesce(max(c.cycle_number), 0) + 1
        into v_cycle_number
        from public.employee_site_cycles c
        where c.employee_id = v_employee.id;

        insert into public.employee_site_cycles (
            employee_id,
            roster_assignment_id,
            site_location_id,
            cycle_number,

            planned_site_in,
            planned_site_out,
            planned_leave_start,
            planned_leave_end,

            actual_site_in,
            actual_site_out,
            actual_leave_start,
            actual_leave_end,

            site_in_trf_id,
            site_out_trf_id,

            status,
            source_type,
            source_reference,
            created_by_user_id,
            remarks
        )
        values (
            v_employee.id,
            v_assignment.id,
            v_site.id,
            v_cycle_number,

            p_planned_d1,
            p_planned_d1 + v_roster.site_days,
            p_planned_d1 + v_roster.site_days,
            p_planned_d1
                + v_roster.site_days
                + v_roster.leave_days
                - 1,

            null,
            null,
            null,
            null,

            null,
            null,

            'PLANNED',
            'HR_MANUAL',
            v_operation_key,
            p_actor_user_id,
            'Planned cycle created through Employee Management.'
        )
        returning *
        into v_cycle;
    elsif v_schedule_editable then
        update public.employee_site_cycles
        set
            roster_assignment_id = v_assignment.id,
            site_location_id = v_site.id,

            planned_site_in = p_planned_d1,
            planned_site_out =
                p_planned_d1 + v_roster.site_days,
            planned_leave_start =
                p_planned_d1 + v_roster.site_days,
            planned_leave_end =
                p_planned_d1
                + v_roster.site_days
                + v_roster.leave_days
                - 1,

            status = 'PLANNED',
            source_type = 'HR_MANUAL',
            source_reference = v_operation_key,
            remarks =
                'Planned cycle updated through Employee Management.'
        where id = v_cycle.id
        returning *
        into v_cycle;
    end if;

    v_result := jsonb_build_object(
        'idempotent', false,
        'employee',
            jsonb_build_object(
                'id', v_employee.id,
                'employee_code', v_employee.employee_code,
                'employee_name', v_employee.employee_name,
                'employee_type', v_employee.employee_type,
                'email', v_employee.email,
                'phone', v_employee.phone,
                'department', v_employee.department,
                'section', v_employee.section,
                'job_title', v_employee.job_title,
                'join_date', v_employee.join_date,
                'point_of_hire', v_employee.point_of_hire,
                'is_active', v_employee.is_active
            ),
        'user',
            jsonb_build_object(
                'id', v_user.id,
                'username', v_user.username,
                'email', v_user.email,
                'is_active', v_user.is_active,
                'must_change_password',
                    v_user.must_change_password
            ),
        'roster_assignment',
            jsonb_build_object(
                'id', v_assignment.id,
                'roster_code', v_roster.code,
                'effective_from', v_assignment.effective_from,
                'effective_to', v_assignment.effective_to
            ),
        'site_cycle',
            jsonb_build_object(
                'id', v_cycle.id,
                'cycle_number', v_cycle.cycle_number,
                'status', v_cycle.status,
                'site_location_id', v_cycle.site_location_id,
                'site_name', v_site.name,
                'planned_site_in', v_cycle.planned_site_in,
                'planned_site_out', v_cycle.planned_site_out,
                'planned_leave_start',
                    v_cycle.planned_leave_start,
                'planned_leave_end',
                    v_cycle.planned_leave_end,
                'actual_site_in', v_cycle.actual_site_in
            ),
        'schedule_editable_after',
            (
                v_cycle.status = 'PLANNED'
                and v_cycle.actual_site_in is null
                and v_cycle.actual_site_out is null
                and v_cycle.actual_leave_start is null
                and v_cycle.actual_leave_end is null
            )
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
        'UPDATE',
        v_employee.id,
        v_employee.employee_code,
        p_actor_user_id,
        v_before,
        v_result
    );

    return v_result;
end;
$function$;
