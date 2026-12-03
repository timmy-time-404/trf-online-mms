-- #66: onboarding leaves the first cycle PLANNED, but no action could record the first arrival, so new
-- employees never reached the normal roster flow. This adds:
--   * confirm_employee_initial_site_in: PLANNED -> ON_SITE with the actual Site In (GA/HR/SUPER_ADMIN, WITA date
--     check by the existing cycle trigger, advisory lock, history row, replay-safe),
--   * the ACTUAL_SITE_IN_CONFIRMED history event type,
--   * a SITE_IN_CONFIRMATION_REQUIRED item in get_roster_attention_queue for PLANNED cycles whose planned
--     Site In has arrived. The queue function is the 0006 version with only that item added.
ALTER TABLE public.employee_site_cycle_history DROP CONSTRAINT employee_site_cycle_history_event_type_check;
ALTER TABLE public.employee_site_cycle_history ADD CONSTRAINT employee_site_cycle_history_event_type_check
  CHECK (event_type = ANY (ARRAY['ACTUAL_SITE_IN_CONFIRMED'::text, 'ACTUAL_SITE_OUT_CONFIRMED'::text, 'LEAVE_START_CONFIRMED'::text,
    'RETURN_TO_SITE_CONFIRMED'::text, 'SUCCESSOR_CREATED'::text, 'STATUS_CORRECTED'::text, 'MANUAL_CORRECTION'::text]));

CREATE OR REPLACE FUNCTION public.confirm_employee_initial_site_in(p_actor_user_id uuid, p_site_cycle_id uuid, p_actual_site_in date, p_remarks text DEFAULT NULL::text)
 RETURNS TABLE(site_cycle_id uuid, employee_id uuid, actual_site_in date, cycle_status text, idempotent boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_actor_role text;
    v_actor_department text;
    v_cycle public.employee_site_cycles%rowtype;
begin
    select actor.actor_role, actor.actor_department
    into v_actor_role, v_actor_department
    from public.require_roster_os_actor(p_actor_user_id, array['GA', 'HR', 'SUPER_ADMIN']::text[]) actor;

    if p_site_cycle_id is null then
        raise exception 'Site cycle ID wajib diisi.' using errcode = '22023';
    end if;
    if p_actual_site_in is null then
        raise exception 'Actual Site In wajib diisi.' using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(p_remarks, '')), '') is null then
        raise exception 'Remarks wajib diisi.' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('CONFIRM_SITE_IN:' || p_site_cycle_id::text, 0));

    select c.* into strict v_cycle
    from public.employee_site_cycles c
    where c.id = p_site_cycle_id
    for update;

    -- A repeated confirmation with the same date is a replay, not a second movement.
    if v_cycle.actual_site_in is not null then
        if v_cycle.actual_site_in <> p_actual_site_in then
            raise exception 'Actual Site In sudah dikonfirmasi pada %, tidak dapat diganti menjadi %.',
                v_cycle.actual_site_in, p_actual_site_in using errcode = '22023';
        end if;
        return query select v_cycle.id, v_cycle.employee_id, v_cycle.actual_site_in, v_cycle.status, true;
        return;
    end if;

    if v_cycle.status <> 'PLANNED' then
        raise exception 'Site cycle berstatus %, Actual Site In hanya dapat dikonfirmasi dari PLANNED.', v_cycle.status
            using errcode = '55000';
    end if;

    -- The planned date is not an arrival. Dates after today are rejected by validate_employee_site_cycle.
    update public.employee_site_cycles
    set actual_site_in = p_actual_site_in,
        status = 'ON_SITE',
        remarks = concat_ws(E'\n', nullif(remarks, ''), nullif(trim(p_remarks), '')),
        updated_at = clock_timestamp()
    where id = v_cycle.id;

    insert into public.employee_site_cycle_history (site_cycle_id, employee_id, event_type, from_status, to_status,
        event_date, actor_type, actor_user_id, actor_role, remarks, metadata)
    values (v_cycle.id, v_cycle.employee_id, 'ACTUAL_SITE_IN_CONFIRMED', v_cycle.status, 'ON_SITE', p_actual_site_in,
        'USER', p_actor_user_id, v_actor_role, trim(p_remarks),
        jsonb_build_object('planned_site_in', v_cycle.planned_site_in));

    return query select v_cycle.id, v_cycle.employee_id, p_actual_site_in, 'ON_SITE'::text, false;
end;
$function$;
ALTER FUNCTION public.confirm_employee_initial_site_in(uuid,uuid,date,text) OWNER TO trf_definer;
GRANT EXECUTE ON FUNCTION public.confirm_employee_initial_site_in(uuid,uuid,date,text) TO trf_auth_runtime;

CREATE OR REPLACE FUNCTION public.get_roster_attention_queue(p_actor_user_id uuid, p_as_of_date date DEFAULT public.business_date())
 RETURNS TABLE(action_code text, priority integer, employee_id uuid, employee_code text, employee_name text, department text, roster_code text, site_cycle_id uuid, cycle_number integer, cycle_status text, planned_site_in date, planned_site_out date, actual_site_in date, actual_site_out date, planned_leave_start date, planned_leave_end date, actual_leave_start date, actual_leave_end date, days_overdue integer, potential_extra_site_days integer, projected_os_days integer, source_reference text, remarks text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_actor_role text;
    v_actor_department text;
begin
    select
        actor.actor_role,
        actor.actor_department
    into
        v_actor_role,
        v_actor_department
    from public.require_roster_os_actor(
        p_actor_user_id,
        array['GA', 'HOD', 'HR', 'SUPER_ADMIN']::text[]
    ) actor;

    if p_as_of_date is null then
        raise exception
            'As-of date wajib diisi.'
        using errcode = '22023';
    end if;

    return query
    with queue_source as (
        select
            case
                when c.status = 'PLANNED'
                 and c.actual_site_in is null
                 and c.planned_site_in <= p_as_of_date
                    then 'SITE_IN_CONFIRMATION_REQUIRED'
                when c.status = 'ON_LEAVE'
                 and c.actual_leave_end is null
                 and c.planned_leave_end < p_as_of_date
                    then 'RETURN_TO_SITE_CONFIRMATION_REQUIRED'

                when c.status = 'TRAVEL_OUT_PENDING'
                 and c.actual_site_out is not null
                 and c.actual_leave_start is null
                    then 'TRAVEL_OUT_CONFIRMATION_REQUIRED'

                when c.status = 'ON_SITE'
                 and c.actual_site_out is null
                 and c.planned_site_out < p_as_of_date
                    then 'POTENTIAL_OVERSTAY'

                when c.status = 'ON_SITE'
                 and c.actual_site_out is null
                 and c.planned_site_out = p_as_of_date
                    then 'SITE_OUT_DUE_TODAY'

                else null
            end as action_code,

            case
                when c.status = 'PLANNED'
                 and c.actual_site_in is null
                 and c.planned_site_in <= p_as_of_date
                    then 1
                when c.status = 'ON_LEAVE'
                 and c.actual_leave_end is null
                 and c.planned_leave_end < p_as_of_date
                    then 1

                when c.status = 'TRAVEL_OUT_PENDING'
                 and c.actual_site_out is not null
                 and c.actual_leave_start is null
                    then 2

                when c.status = 'ON_SITE'
                 and c.actual_site_out is null
                 and c.planned_site_out < p_as_of_date
                    then 3

                when c.status = 'ON_SITE'
                 and c.actual_site_out is null
                 and c.planned_site_out = p_as_of_date
                    then 4

                else 99
            end as priority,

            e.id as employee_id,
            e.employee_code,
            e.employee_name,
            e.department,

            p.code as roster_code,

            c.id as site_cycle_id,
            c.cycle_number,
            c.status as cycle_status,

            c.planned_site_in,
            c.planned_site_out,
            c.actual_site_in,
            c.actual_site_out,

            c.planned_leave_start,
            c.planned_leave_end,
            c.actual_leave_start,
            c.actual_leave_end,

            case
                when c.status = 'PLANNED'
                 and c.actual_site_in is null
                 and c.planned_site_in <= p_as_of_date
                    then p_as_of_date - c.planned_site_in
                when c.status = 'ON_LEAVE'
                 and c.actual_leave_end is null
                 and c.planned_leave_end < p_as_of_date
                    then p_as_of_date - c.planned_leave_end

                when c.status = 'ON_SITE'
                 and c.actual_site_out is null
                 and c.planned_site_out < p_as_of_date
                    then p_as_of_date - c.planned_site_out

                else 0
            end::integer as days_overdue,

            case
                when c.status = 'ON_SITE'
                 and c.actual_site_out is null
                 and c.planned_site_out < p_as_of_date
                    then p_as_of_date - c.planned_site_out

                else 0
            end::integer as potential_extra_site_days,

            c.source_reference,
            c.remarks
        from public.employee_site_cycles c
        join public.employees e
          on e.id = c.employee_id
         and coalesce(e.is_active, true) = true
        join public.employee_roster_assignments a
          on a.id = c.roster_assignment_id
         and a.effective_to is null
        join public.roster_patterns p
          on p.id = a.roster_pattern_id
         and coalesce(p.is_active, true) = true
        where c.status in (
            'PLANNED',
            'ON_SITE',
            'TRAVEL_OUT_PENDING',
            'ON_LEAVE'
        )
          and (
                v_actor_role <> 'HOD'
                or public.normalize_department(e.department)
                   = public.normalize_department(v_actor_department)
              )
    )
    select
        q.action_code,
        q.priority,

        q.employee_id,
        q.employee_code,
        q.employee_name,
        q.department,

        q.roster_code,

        q.site_cycle_id,
        q.cycle_number,
        q.cycle_status,

        q.planned_site_in,
        q.planned_site_out,
        q.actual_site_in,
        q.actual_site_out,

        q.planned_leave_start,
        q.planned_leave_end,
        q.actual_leave_start,
        q.actual_leave_end,

        q.days_overdue,
        q.potential_extra_site_days,

        case
            when q.action_code = 'POTENTIAL_OVERSTAY'
                then public.calculate_overstay_os_days(
                    q.roster_code,
                    q.potential_extra_site_days
                )
            else 0
        end as projected_os_days,

        q.source_reference,
        q.remarks
    from queue_source q
    where q.action_code is not null
    order by
        q.priority,
        q.days_overdue desc,
        q.employee_code;
end;
$function$;
