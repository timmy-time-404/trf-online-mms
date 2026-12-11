ALTER TABLE public.trfs ADD COLUMN created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;
-- Use recorded creation history only. Legacy rows without evidence remain owner-managed.
UPDATE public.trfs t SET created_by_user_id=(select u.id from public.status_history h
  join public.users u on u.id::text=h.changed_by where h.trf_id=t.id and h.old_status is null
  order by h.changed_at,h.id limit 1);
ALTER TABLE public.admin_audit DROP CONSTRAINT admin_audit_entity_check;
ALTER TABLE public.admin_audit ADD CONSTRAINT admin_audit_entity_check CHECK (entity IN ('USER','EMPLOYEE','HOTEL','LOCATION','TRF'));
