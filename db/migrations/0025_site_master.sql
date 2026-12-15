CREATE UNIQUE INDEX locations_site_code_key ON public.locations(upper(btrim(code)))
WHERE type='SITE' AND code IS NOT NULL;
GRANT INSERT (name,code,type) ON public.locations TO trf_auth_runtime;
ALTER TABLE public.admin_audit DROP CONSTRAINT admin_audit_entity_check;
ALTER TABLE public.admin_audit ADD CONSTRAINT admin_audit_entity_check CHECK (entity IN ('USER','EMPLOYEE','HOTEL','LOCATION'));
