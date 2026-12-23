-- The employee list stopped at 1000 rows, so later names could be neither seen nor found.
-- Search and paging now run here; the summary always covers the whole directory.
CREATE INDEX users_employee_idx ON public.users(employee_id);

-- Dropped rather than overloaded: two versions with default arguments would make calls ambiguous.
-- The defaults keep the previous API release working while a deploy is in progress.
DROP FUNCTION public.list_employee_management_records(uuid,text,boolean);

CREATE FUNCTION public.list_employee_management_records(p_actor_user_id uuid, p_search text DEFAULT NULL::text, p_include_inactive boolean DEFAULT true, p_limit integer DEFAULT 1000, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_search text := lower(nullif(btrim(p_search), ''));
    v_result jsonb;
begin
    perform 1
    from public.require_roster_os_actor(
        p_actor_user_id,
        array['HR', 'SUPER_ADMIN']::text[]
    );

    with records as (
        select
            e.id as employee_id,
            e.employee_code,
            e.employee_name,
            coalesce(e.employee_type, 'EMPLOYEE') as employee_type,
            coalesce(e.email, u.email) as email,
            e.phone,
            e.department,
            e.section,
            e.job_title,
            e.join_date,
            e.point_of_hire,
            coalesce(e.is_active, true) as employee_is_active,

            u.id as user_id,
            u.username,
            u.role as user_role,
            coalesce(u.is_active, false) as user_is_active,
            coalesce(u.must_change_password, false)
                as must_change_password,

            a.id as roster_assignment_id,
            r.id as roster_pattern_id,
            r.code as roster_code,
            r.name as roster_name,
            r.site_days,
            r.leave_days,
            a.effective_from as roster_effective_from,
            a.effective_to as roster_effective_to,

            c.id as site_cycle_id,
            c.cycle_number,
            c.status as cycle_status,
            c.site_location_id,
            l.name as site_name,
            c.planned_site_in,
            c.planned_site_out,
            c.planned_leave_start,
            c.planned_leave_end,
            c.actual_site_in,
            c.actual_site_out,
            c.actual_leave_start,
            c.actual_leave_end,

            (
                c.id is null
                or (
                    c.status = 'PLANNED'
                    and c.actual_site_in is null
                    and c.actual_site_out is null
                    and c.actual_leave_start is null
                    and c.actual_leave_end is null
                )
            ) as schedule_editable,

            lower(concat_ws(
                ' ',
                e.employee_code,
                e.employee_name,
                e.department,
                e.section,
                e.job_title,
                e.phone,
                e.email,
                u.email,
                r.code,
                l.name,
                c.status
            )) as search_text

        from public.employees e

        left join lateral (
            select user_row.*
            from public.users user_row
            where user_row.role = 'EMPLOYEE'
              and (
                    user_row.employee_id = e.id
                 or user_row.id = e.user_id
                 or user_row.username = e.employee_code
              )
            order by
                case
                    when user_row.employee_id = e.id then 0
                    when user_row.id = e.user_id then 1
                    else 2
                end,
                user_row.id
            limit 1
        ) u on true

        left join lateral (
            select assignment_row.*
            from public.employee_roster_assignments assignment_row
            where assignment_row.employee_id = e.id
              and assignment_row.effective_to is null
            order by
                assignment_row.effective_from desc,
                assignment_row.created_at desc,
                assignment_row.id desc
            limit 1
        ) a on true

        left join public.roster_patterns r
          on r.id = a.roster_pattern_id

        left join lateral (
            select cycle_row.*
            from public.employee_site_cycles cycle_row
            where cycle_row.employee_id = e.id
              and cycle_row.status in (
                    'PLANNED',
                    'ON_SITE',
                    'TRAVEL_OUT_PENDING',
                    'ON_LEAVE'
              )
            order by
                cycle_row.cycle_number desc,
                cycle_row.created_at desc,
                cycle_row.id desc
            limit 1
        ) c on true

        left join public.locations l
          on l.id = c.site_location_id

        where (
            coalesce(p_include_inactive, true)
            or (
                coalesce(e.is_active, true) = true
                and coalesce(u.is_active, false) = true
            )
        )
    ),
    matched as (
        select *
        from records
        where v_search is null
           or strpos(search_text, v_search) > 0
    ),
    page as (
        select *
        from matched
        order by employee_name, employee_code, employee_id
        limit p_limit
        offset p_offset
    )
    select jsonb_build_object(
        'items',
            coalesce(
                (
                    select jsonb_agg(
                        to_jsonb(page) - 'search_text'
                        order by employee_name, employee_code, employee_id
                    )
                    from page
                ),
                '[]'::jsonb
            ),
        'total',
            (select count(*) from matched),
        'returned',
            (select count(*) from page),
        'summary',
            (
                select jsonb_build_object(
                    'total', count(*),
                    'active', count(*) filter (
                        where employee_is_active and user_is_active
                    ),
                    'planned', count(*) filter (
                        where cycle_status = 'PLANNED'
                    )
                )
                from records
            )
    )
    into v_result;

    return v_result;
end;
$function$;

REVOKE ALL ON FUNCTION public.list_employee_management_records(uuid,text,boolean,integer,integer) FROM PUBLIC;
ALTER FUNCTION public.list_employee_management_records(uuid,text,boolean,integer,integer) OWNER TO trf_definer;
GRANT EXECUTE ON FUNCTION public.list_employee_management_records(uuid,text,boolean,integer,integer) TO trf_auth_runtime;
