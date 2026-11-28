-- Owner decision Q6b: employees confirm their WhatsApp number with a code sent to it, at first
-- login and again whenever the number changes. phone_verified holds the normalized number that
-- was confirmed; a different employees.phone means the new number still needs a code.
ALTER TABLE public.employees ADD COLUMN phone_verified text;
GRANT UPDATE (phone_verified) ON public.employees TO trf_auth_runtime;

CREATE TABLE public.phone_verification_codes (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone text NOT NULL,
  -- sha256 of user id and code; the plain code exists only in the WhatsApp message.
  code_hash text NOT NULL,
  attempts smallint NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX phone_verification_codes_user_idx ON public.phone_verification_codes (user_id, created_at DESC);
REVOKE ALL ON public.phone_verification_codes FROM PUBLIC;
GRANT SELECT, INSERT ON public.phone_verification_codes TO trf_auth_runtime;
GRANT UPDATE (attempts, verified_at) ON public.phone_verification_codes TO trf_auth_runtime;

-- Verification codes belong to no TRF or Early Recall.
ALTER TABLE public.notification_outbox DROP CONSTRAINT notification_outbox_source_check;
ALTER TABLE public.notification_outbox ADD CONSTRAINT notification_outbox_source_check CHECK (
  num_nonnulls(trf_id, early_recall_id) = 1
  OR (template_key = 'PHONE_VERIFICATION' AND num_nonnulls(trf_id, early_recall_id) = 0));
