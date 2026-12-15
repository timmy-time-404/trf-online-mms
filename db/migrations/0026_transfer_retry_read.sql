-- Read successful employee updates for idempotent transfer retries; audit writes remain append-only.
GRANT SELECT (operation_key,action,employee_id,actor_user_id,after_data)
ON public.employee_management_audit TO trf_auth_runtime;
