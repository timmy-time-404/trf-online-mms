-- Preserve the validation date when an approver changes the trip dates without rewriting the actual submission time.
ALTER TABLE public.trfs ADD COLUMN urgency_reference_date date;
GRANT UPDATE (urgency_reference_date) ON public.trfs TO trf_auth_runtime;
