-- One outbox row can hold several WhatsApp messages (status text + one per GA document).
-- Remember the accepted ones so a retry never repeats them.
ALTER TABLE public.notification_outbox ADD COLUMN delivered_parts text[] NOT NULL DEFAULT '{}';
GRANT UPDATE (delivered_parts) ON public.notification_outbox TO trf_auth_runtime;
