-- SUPER_ADMIN assigns the named PIC through the existing server-authorized user-management API.
-- No password, role-administration, or audit-update privileges are added.
GRANT INSERT (account_employee_id), UPDATE (account_employee_id)
ON public.users TO trf_auth_runtime;
-- Read the latest dated HR source snapshot for the already role-restricted Employee Management page.
GRANT SELECT (created_at) ON public.employee_management_audit TO trf_auth_runtime;
