-- BOT RENNN: PostgreSQL schema ported from Supabase public schema.
-- Minimal auth.users compatibility table preserves profile foreign keys.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY, email text, encrypted_password text,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  email_confirmed_at timestamptz, last_sign_in_at timestamptz,
  created_at timestamptz, updated_at timestamptz
);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE TABLE IF NOT EXISTS public.admin_broadcasts (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  message_text text NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  target_count integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  completed_at timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public.admin_telegram_whitelist (
  telegram_user_id bigint NOT NULL,
  label text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.affiliate_accounts (
  user_id uuid NOT NULL,
  referral_code text NOT NULL DEFAULT upper(substr(replace((gen_random_uuid())::text, '-'::text, ''::text), 1, 10)),
  status text NOT NULL DEFAULT 'active'::text,
  balance bigint NOT NULL DEFAULT 0,
  total_earned bigint NOT NULL DEFAULT 0,
  total_paid bigint NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.affiliate_commissions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  affiliate_user_id uuid NOT NULL,
  referred_user_id uuid NOT NULL,
  topup_request_id uuid,
  credit_transaction_id uuid NOT NULL,
  topup_credits bigint NOT NULL,
  commission_amount bigint NOT NULL,
  commission_percent numeric(5,2) NOT NULL,
  status text NOT NULL DEFAULT 'available'::text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.affiliate_pending_referrals (
  telegram_user_id bigint NOT NULL,
  referral_code text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  expires_at timestamp with time zone NOT NULL DEFAULT (now() + '7 days'::interval)
);

CREATE TABLE IF NOT EXISTS public.affiliate_referrals (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL,
  referred_user_id uuid NOT NULL,
  referral_code text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.affiliate_settings (
  key text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  commission_percent numeric(5,2) NOT NULL DEFAULT 10,
  contact_username text NOT NULL DEFAULT 'Renovt'::text,
  updated_by uuid,
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.affiliate_withdrawals (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  affiliate_user_id uuid NOT NULL,
  amount bigint NOT NULL,
  status text NOT NULL DEFAULT 'paid'::text,
  admin_note text,
  processed_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  paid_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  amount bigint NOT NULL,
  balance_after bigint,
  transaction_type text NOT NULL,
  description text,
  reference_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.generation_download_tokens (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  token_hash text NOT NULL,
  job_id uuid NOT NULL,
  user_id uuid NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  last_used_at timestamp with time zone,
  download_count integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.generation_jobs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  platform text NOT NULL DEFAULT 'web'::text,
  provider text,
  model text,
  prompt text NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  credits_charged bigint NOT NULL DEFAULT 0,
  provider_job_id text,
  result_url text,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  started_at timestamp with time zone,
  completed_at timestamp with time zone,
  input_media jsonb NOT NULL DEFAULT '[]'::jsonb,
  idempotency_key text,
  refunded_at timestamp with time zone,
  provider_cost_idr bigint NOT NULL DEFAULT 0,
  profit_idr bigint NOT NULL DEFAULT 0,
  telegram_chat_id bigint,
  attempt_count integer NOT NULL DEFAULT 0,
  model_label text,
  telegram_sent_at timestamp with time zone,
  telegram_send_attempts integer NOT NULL DEFAULT 0,
  delivery_status text NOT NULL DEFAULT 'pending'::text,
  delivery_next_attempt_at timestamp with time zone,
  delivery_locked_at timestamp with time zone,
  output_storage_path text,
  output_stored_at timestamp with time zone,
  output_expires_at timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public.generation_pricing (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  model text NOT NULL,
  label text NOT NULL,
  credits_per_generation bigint NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.platform_settings (
  key text NOT NULL,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  description text,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_by uuid
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid NOT NULL,
  display_name text,
  role text NOT NULL DEFAULT 'user'::text,
  status text NOT NULL DEFAULT 'active'::text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sml_generator_sessions (
  telegram_user_id bigint NOT NULL,
  chat_id bigint NOT NULL,
  user_id uuid NOT NULL,
  model_id text NOT NULL,
  step text NOT NULL,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  expires_at timestamp with time zone NOT NULL DEFAULT (now() + '02:00:00'::interval)
);

CREATE TABLE IF NOT EXISTS public.telegram_accounts (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  telegram_user_id bigint NOT NULL,
  telegram_username text,
  linked_at timestamp with time zone NOT NULL DEFAULT now(),
  telegram_first_name text,
  telegram_last_name text
);

CREATE TABLE IF NOT EXISTS public.telegram_bot_messages (
  chat_id bigint NOT NULL,
  message_id bigint NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.telegram_generator_sessions (
  telegram_user_id bigint NOT NULL,
  chat_id bigint NOT NULL,
  user_id uuid NOT NULL,
  model_id text NOT NULL,
  step text NOT NULL,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  expires_at timestamp with time zone NOT NULL DEFAULT (now() + '02:00:00'::interval)
);

CREATE TABLE IF NOT EXISTS public.telegram_group_memberships (
  telegram_user_id bigint NOT NULL,
  telegram_username text,
  is_member boolean NOT NULL DEFAULT false,
  checked_at timestamp with time zone,
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.topup_payment_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  topup_request_id uuid NOT NULL,
  actor_user_id uuid,
  event_type text NOT NULL,
  note text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.topup_requests (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  amount_idr bigint NOT NULL,
  credits_requested bigint NOT NULL,
  payment_method text,
  payment_reference text,
  proof_url text,
  status text NOT NULL DEFAULT 'pending'::text,
  reviewed_by uuid,
  reviewed_at timestamp with time zone,
  admin_note text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.wallets (
  user_id uuid NOT NULL,
  balance bigint NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);


ALTER TABLE public.admin_broadcasts ADD CONSTRAINT admin_broadcasts_pkey PRIMARY KEY (id);

ALTER TABLE public.admin_broadcasts ADD CONSTRAINT admin_broadcasts_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'completed'::text, 'failed'::text, 'cancelled'::text])));

ALTER TABLE public.admin_telegram_whitelist ADD CONSTRAINT admin_telegram_whitelist_pkey PRIMARY KEY (telegram_user_id);

ALTER TABLE public.affiliate_accounts ADD CONSTRAINT affiliate_accounts_balance_check CHECK ((balance >= 0));

ALTER TABLE public.affiliate_accounts ADD CONSTRAINT affiliate_accounts_pkey PRIMARY KEY (user_id);

ALTER TABLE public.affiliate_accounts ADD CONSTRAINT affiliate_accounts_referral_code_key UNIQUE (referral_code);

ALTER TABLE public.affiliate_accounts ADD CONSTRAINT affiliate_accounts_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])));

ALTER TABLE public.affiliate_accounts ADD CONSTRAINT affiliate_accounts_total_earned_check CHECK ((total_earned >= 0));

ALTER TABLE public.affiliate_accounts ADD CONSTRAINT affiliate_accounts_total_paid_check CHECK ((total_paid >= 0));



ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_commission_amount_check CHECK ((commission_amount > 0));

ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_commission_percent_check CHECK (((commission_percent > (0)::numeric) AND (commission_percent <= (100)::numeric)));


ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_credit_transaction_id_key UNIQUE (credit_transaction_id);

ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_pkey PRIMARY KEY (id);


ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_status_check CHECK ((status = ANY (ARRAY['available'::text, 'reversed'::text])));

ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_topup_credits_check CHECK ((topup_credits > 0));


ALTER TABLE public.affiliate_pending_referrals ADD CONSTRAINT affiliate_pending_referrals_pkey PRIMARY KEY (telegram_user_id);

ALTER TABLE public.affiliate_referrals ADD CONSTRAINT affiliate_referrals_no_self CHECK ((referrer_user_id <> referred_user_id));

ALTER TABLE public.affiliate_referrals ADD CONSTRAINT affiliate_referrals_pkey PRIMARY KEY (id);


ALTER TABLE public.affiliate_referrals ADD CONSTRAINT affiliate_referrals_referred_user_id_key UNIQUE (referred_user_id);


ALTER TABLE public.affiliate_settings ADD CONSTRAINT affiliate_settings_commission_percent_check CHECK (((commission_percent >= (0)::numeric) AND (commission_percent <= (100)::numeric)));

ALTER TABLE public.affiliate_settings ADD CONSTRAINT affiliate_settings_key_check CHECK ((key = 'program'::text));

ALTER TABLE public.affiliate_settings ADD CONSTRAINT affiliate_settings_pkey PRIMARY KEY (key);



ALTER TABLE public.affiliate_withdrawals ADD CONSTRAINT affiliate_withdrawals_amount_check CHECK ((amount > 0));

ALTER TABLE public.affiliate_withdrawals ADD CONSTRAINT affiliate_withdrawals_pkey PRIMARY KEY (id);


ALTER TABLE public.affiliate_withdrawals ADD CONSTRAINT affiliate_withdrawals_status_check CHECK ((status = ANY (ARRAY['paid'::text, 'cancelled'::text])));

ALTER TABLE public.credit_transactions ADD CONSTRAINT credit_transactions_pkey PRIMARY KEY (id);

ALTER TABLE public.credit_transactions ADD CONSTRAINT credit_transactions_transaction_type_check CHECK ((transaction_type = ANY (ARRAY['topup'::text, 'generation'::text, 'admin_adjustment'::text, 'refund'::text])));


ALTER TABLE public.generation_download_tokens ADD CONSTRAINT generation_download_tokens_download_count_check CHECK ((download_count >= 0));


ALTER TABLE public.generation_download_tokens ADD CONSTRAINT generation_download_tokens_pkey PRIMARY KEY (id);

ALTER TABLE public.generation_download_tokens ADD CONSTRAINT generation_download_tokens_token_hash_key UNIQUE (token_hash);


ALTER TABLE public.generation_jobs ADD CONSTRAINT generation_jobs_credits_charged_check CHECK ((credits_charged >= 0));

ALTER TABLE public.generation_jobs ADD CONSTRAINT generation_jobs_pkey PRIMARY KEY (id);

ALTER TABLE public.generation_jobs ADD CONSTRAINT generation_jobs_platform_check CHECK ((platform = ANY (ARRAY['web'::text, 'telegram'::text])));

ALTER TABLE public.generation_jobs ADD CONSTRAINT generation_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'cancelled'::text])));


ALTER TABLE public.generation_pricing ADD CONSTRAINT generation_pricing_credits_per_generation_check CHECK ((credits_per_generation >= 0));

ALTER TABLE public.generation_pricing ADD CONSTRAINT generation_pricing_pkey PRIMARY KEY (id);

ALTER TABLE public.generation_pricing ADD CONSTRAINT generation_pricing_provider_model_key UNIQUE (provider, model);

ALTER TABLE public.platform_settings ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (key);



ALTER TABLE public.profiles ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'user'::text])));

ALTER TABLE public.profiles ADD CONSTRAINT profiles_status_check CHECK ((status = ANY (ARRAY['active'::text, 'restricted'::text, 'disabled'::text])));

ALTER TABLE public.sml_generator_sessions ADD CONSTRAINT sml_generator_sessions_pkey PRIMARY KEY (telegram_user_id);


ALTER TABLE public.telegram_accounts ADD CONSTRAINT telegram_accounts_pkey PRIMARY KEY (id);

ALTER TABLE public.telegram_accounts ADD CONSTRAINT telegram_accounts_telegram_user_id_key UNIQUE (telegram_user_id);


ALTER TABLE public.telegram_accounts ADD CONSTRAINT telegram_accounts_user_id_key UNIQUE (user_id);

ALTER TABLE public.telegram_bot_messages ADD CONSTRAINT telegram_bot_messages_pkey PRIMARY KEY (chat_id, message_id);

ALTER TABLE public.telegram_generator_sessions ADD CONSTRAINT telegram_generator_sessions_pkey PRIMARY KEY (telegram_user_id);


ALTER TABLE public.telegram_group_memberships ADD CONSTRAINT telegram_group_memberships_pkey PRIMARY KEY (telegram_user_id);


ALTER TABLE public.topup_payment_events ADD CONSTRAINT topup_payment_events_event_type_check CHECK ((event_type = ANY (ARRAY['submitted'::text, 'approved'::text, 'rejected'::text])));

ALTER TABLE public.topup_payment_events ADD CONSTRAINT topup_payment_events_pkey PRIMARY KEY (id);


ALTER TABLE public.topup_requests ADD CONSTRAINT topup_requests_amount_idr_check CHECK ((amount_idr > 0));

ALTER TABLE public.topup_requests ADD CONSTRAINT topup_requests_credits_requested_check CHECK ((credits_requested > 0));

ALTER TABLE public.topup_requests ADD CONSTRAINT topup_requests_pkey PRIMARY KEY (id);


ALTER TABLE public.topup_requests ADD CONSTRAINT topup_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])));


ALTER TABLE public.wallets ADD CONSTRAINT wallets_balance_check CHECK ((balance >= 0));

ALTER TABLE public.wallets ADD CONSTRAINT wallets_pkey PRIMARY KEY (user_id);


ALTER TABLE public.admin_broadcasts ADD CONSTRAINT admin_broadcasts_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id);
ALTER TABLE public.affiliate_accounts ADD CONSTRAINT affiliate_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_affiliate_user_id_fkey FOREIGN KEY (affiliate_user_id) REFERENCES profiles(id) ON DELETE RESTRICT;
ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_credit_transaction_id_fkey FOREIGN KEY (credit_transaction_id) REFERENCES credit_transactions(id) ON DELETE RESTRICT;
ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_referred_user_id_fkey FOREIGN KEY (referred_user_id) REFERENCES profiles(id) ON DELETE RESTRICT;
ALTER TABLE public.affiliate_commissions ADD CONSTRAINT affiliate_commissions_topup_request_id_fkey FOREIGN KEY (topup_request_id) REFERENCES topup_requests(id) ON DELETE SET NULL;
ALTER TABLE public.affiliate_referrals ADD CONSTRAINT affiliate_referrals_referred_user_id_fkey FOREIGN KEY (referred_user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.affiliate_referrals ADD CONSTRAINT affiliate_referrals_referrer_user_id_fkey FOREIGN KEY (referrer_user_id) REFERENCES profiles(id) ON DELETE RESTRICT;
ALTER TABLE public.affiliate_settings ADD CONSTRAINT affiliate_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public.affiliate_withdrawals ADD CONSTRAINT affiliate_withdrawals_affiliate_user_id_fkey FOREIGN KEY (affiliate_user_id) REFERENCES profiles(id) ON DELETE RESTRICT;
ALTER TABLE public.affiliate_withdrawals ADD CONSTRAINT affiliate_withdrawals_processed_by_fkey FOREIGN KEY (processed_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public.credit_transactions ADD CONSTRAINT credit_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.generation_download_tokens ADD CONSTRAINT generation_download_tokens_job_id_fkey FOREIGN KEY (job_id) REFERENCES generation_jobs(id) ON DELETE CASCADE;
ALTER TABLE public.generation_download_tokens ADD CONSTRAINT generation_download_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.generation_jobs ADD CONSTRAINT generation_jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.platform_settings ADD CONSTRAINT platform_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES profiles(id);
ALTER TABLE public.profiles ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.sml_generator_sessions ADD CONSTRAINT sml_generator_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.telegram_accounts ADD CONSTRAINT telegram_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.telegram_generator_sessions ADD CONSTRAINT telegram_generator_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.topup_payment_events ADD CONSTRAINT topup_payment_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES profiles(id);
ALTER TABLE public.topup_payment_events ADD CONSTRAINT topup_payment_events_topup_request_id_fkey FOREIGN KEY (topup_request_id) REFERENCES topup_requests(id) ON DELETE CASCADE;
ALTER TABLE public.topup_requests ADD CONSTRAINT topup_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES profiles(id);
ALTER TABLE public.topup_requests ADD CONSTRAINT topup_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.wallets ADD CONSTRAINT wallets_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS affiliate_commissions_affiliate_idx ON public.affiliate_commissions USING btree (affiliate_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS affiliate_referrals_referrer_idx ON public.affiliate_referrals USING btree (referrer_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS affiliate_withdrawals_affiliate_idx ON public.affiliate_withdrawals USING btree (affiliate_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS generation_download_tokens_expiry_idx ON public.generation_download_tokens USING btree (expires_at);

CREATE INDEX IF NOT EXISTS generation_download_tokens_job_id_idx ON public.generation_download_tokens USING btree (job_id);

CREATE INDEX IF NOT EXISTS generation_jobs_delivery_retry_idx ON public.generation_jobs USING btree (delivery_status, delivery_next_attempt_at) WHERE (delivery_status = ANY (ARRAY['pending'::text, 'retrying'::text]));

CREATE UNIQUE INDEX IF NOT EXISTS generation_jobs_idempotency_key_uidx ON public.generation_jobs USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX IF NOT EXISTS generation_jobs_output_expiry_idx ON public.generation_jobs USING btree (output_expires_at) WHERE (output_storage_path IS NOT NULL);

CREATE INDEX IF NOT EXISTS generation_jobs_queue_idx ON public.generation_jobs USING btree (status, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'processing'::text]));

CREATE UNIQUE INDEX IF NOT EXISTS generation_jobs_sml_idempotency_uidx ON public.generation_jobs USING btree (provider, idempotency_key) WHERE ((provider = 'sml'::text) AND (idempotency_key IS NOT NULL));

CREATE INDEX IF NOT EXISTS generation_jobs_user_created_idx ON public.generation_jobs USING btree (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS telegram_generator_sessions_expires_at_idx ON public.telegram_generator_sessions USING btree (expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS topup_requests_casaku_reference_uidx ON public.topup_requests USING btree (payment_reference) WHERE ((payment_method = 'casaku_qris'::text) AND (payment_reference IS NOT NULL));

CREATE OR REPLACE FUNCTION private.bot_rennn_debit(p_user_id uuid, p_credits bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_balance bigint;
begin
  if p_credits <= 0 then raise exception 'invalid_credit_amount'; end if;
  update public.wallets
     set balance = balance - p_credits, updated_at = now()
   where user_id = p_user_id and balance >= p_credits
   returning balance into v_balance;
  if not found then raise exception 'insufficient_balance'; end if;
  return v_balance;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.bot_rennn_refund(p_user_id uuid, p_credits bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_balance bigint;
begin
  if p_credits <= 0 then raise exception 'invalid_credit_amount'; end if;
  update public.wallets
     set balance = balance + p_credits, updated_at = now()
   where user_id = p_user_id
   returning balance into v_balance;
  if not found then raise exception 'wallet_not_found'; end if;
  return v_balance;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin' and p.status = 'active'
    );
$function$
;

CREATE OR REPLACE FUNCTION private.on_topup_credit_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_affiliate_user_id uuid;
  v_percent numeric(5,2);
  v_commission bigint;
  v_commission_id uuid;
  v_topup_request_id uuid;
begin
  if new.transaction_type <> 'topup' or new.amount <= 0 or new.reference_id is null then
    return new;
  end if;

  select r.referrer_user_id
    into v_affiliate_user_id
  from public.affiliate_referrals r
  join public.affiliate_accounts a
    on a.user_id = r.referrer_user_id and a.status = 'active'
  where r.referred_user_id = new.user_id
  limit 1;

  if v_affiliate_user_id is null then
    return new;
  end if;

  select s.commission_percent
    into v_percent
  from public.affiliate_settings s
  where s.key = 'program' and s.enabled = true;

  if v_percent is null or v_percent <= 0 then
    return new;
  end if;

  v_commission := round(new.amount::numeric * v_percent / 100)::bigint;
  if v_commission <= 0 then
    return new;
  end if;

  select tr.id
    into v_topup_request_id
  from public.topup_requests tr
  where tr.id = new.reference_id
  limit 1;

  insert into public.affiliate_commissions(
    affiliate_user_id, referred_user_id, topup_request_id,
    credit_transaction_id, topup_credits, commission_amount, commission_percent
  ) values (
    v_affiliate_user_id, new.user_id, v_topup_request_id,
    new.id, new.amount, v_commission, v_percent
  )
  on conflict (credit_transaction_id) do nothing
  returning id into v_commission_id;

  if v_commission_id is not null then
    update public.affiliate_accounts
       set balance = balance + v_commission,
           total_earned = total_earned + v_commission,
           updated_at = now()
     where user_id = v_affiliate_user_id;
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_adjust_credits(p_user_id uuid, p_amount bigint, p_description text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_balance bigint; v_new_balance bigint;
begin
  if not private.is_admin() then raise exception 'Akses admin diperlukan'; end if;
  if p_user_id is null or p_amount is null or p_amount = 0 then raise exception 'Nominal Rupiah tidak valid'; end if;
  if abs(p_amount) > 1000000000 then raise exception 'Nominal terlalu besar'; end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'user') then raise exception 'Pelanggan tidak ditemukan'; end if;
  select balance into v_balance from public.wallets where user_id = p_user_id for update;
  if not found then raise exception 'Wallet pelanggan tidak ditemukan'; end if;
  v_new_balance := v_balance + p_amount;
  if v_new_balance < 0 then raise exception 'Saldo Rupiah tidak mencukupi'; end if;
  update public.wallets set balance = v_new_balance, updated_at = now() where user_id = p_user_id;
  insert into public.credit_transactions(user_id, amount, balance_after, transaction_type, description)
  values (p_user_id, p_amount, v_new_balance, 'admin_adjustment',
    coalesce(nullif(left(trim(p_description),250),''), case when p_amount > 0 then 'Penambahan saldo Rupiah oleh admin' else 'Pengurangan saldo Rupiah oleh admin' end));
  return v_new_balance;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_manual_topup(p_user_id uuid, p_credits bigint, p_description text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_balance bigint;
  v_topup_id uuid;
  v_tx_id uuid;
begin
  if not private.is_admin() then raise exception 'Akses admin diperlukan'; end if;
  if p_user_id is null or p_credits is null or p_credits <= 0 or p_credits > 1000000000 then
    raise exception 'Nominal top-up tidak valid';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'user' and status = 'active') then
    raise exception 'Pelanggan tidak ditemukan atau tidak aktif';
  end if;

  select balance into v_balance
  from public.wallets where user_id = p_user_id for update;
  if not found then raise exception 'Wallet pelanggan tidak ditemukan'; end if;

  insert into public.topup_requests(
    user_id, amount_idr, credits_requested, payment_method,
    payment_reference, status, reviewed_by, reviewed_at, admin_note
  ) values (
    p_user_id, p_credits, p_credits, 'admin_manual',
    'ADMIN-' || replace(gen_random_uuid()::text, '-', ''),
    'approved', auth.uid(), now(),
    coalesce(nullif(left(trim(coalesce(p_description, '')), 500), ''), 'Top-up manual dikonfirmasi admin')
  )
  returning id into v_topup_id;

  v_balance := v_balance + p_credits;
  update public.wallets set balance = v_balance, updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_transactions(
    user_id, amount, balance_after, transaction_type, description, reference_id
  ) values (
    p_user_id, p_credits, v_balance, 'topup',
    coalesce(nullif(left(trim(coalesce(p_description, '')), 250), ''), 'Top-up manual melalui admin'),
    v_topup_id
  ) returning id into v_tx_id;

  insert into public.topup_payment_events(topup_request_id, actor_user_id, event_type, note)
  values (v_topup_id, auth.uid(), 'approved', 'Top-up manual dikonfirmasi admin');

  return jsonb_build_object(
    'ok', true, 'topup_id', v_topup_id, 'credit_transaction_id', v_tx_id,
    'credited', p_credits, 'balance_after', v_balance
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_record_affiliate_payout(p_affiliate_user_id uuid, p_amount bigint, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_balance bigint;
  v_remaining bigint;
begin
  if not private.is_admin() then raise exception 'Akses admin diperlukan'; end if;
  if p_affiliate_user_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pencairan tidak valid';
  end if;

  select balance into v_balance
  from public.affiliate_accounts
  where user_id = p_affiliate_user_id
  for update;
  if not found then raise exception 'Akun affiliate tidak ditemukan'; end if;
  if p_amount > v_balance then raise exception 'Saldo affiliate tidak mencukupi'; end if;

  v_remaining := v_balance - p_amount;
  update public.affiliate_accounts
     set balance = v_remaining,
         total_paid = total_paid + p_amount,
         updated_at = now()
   where user_id = p_affiliate_user_id;

  insert into public.affiliate_withdrawals(
    affiliate_user_id, amount, status, admin_note, processed_by, paid_at
  ) values (
    p_affiliate_user_id, p_amount, 'paid',
    nullif(left(trim(coalesce(p_note, '')), 500), ''),
    auth.uid(), now()
  );

  return jsonb_build_object('ok', true, 'balance_after', v_remaining, 'paid', p_amount);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_review_topup(p_topup_id uuid, p_action text, p_note text DEFAULT NULL::text, p_credits_awarded bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_request public.topup_requests%rowtype; v_balance bigint; v_amount bigint;
begin
  if not private.is_admin() then raise exception 'Akses admin diperlukan'; end if;
  if p_action not in ('approved','rejected') then raise exception 'Tindakan tidak valid'; end if;
  select * into v_request from public.topup_requests where id=p_topup_id for update;
  if not found then raise exception 'Permintaan top up tidak ditemukan'; end if;
  if v_request.status <> 'pending' then raise exception 'Permintaan ini sudah diproses'; end if;
  if p_action='approved' then
    v_amount := coalesce(p_credits_awarded, v_request.amount_idr);
    if v_amount <= 0 or v_amount > 1000000000 then raise exception 'Nominal Rupiah tidak valid'; end if;
    select balance into v_balance from public.wallets where user_id=v_request.user_id for update;
    if not found then raise exception 'Wallet pelanggan tidak ditemukan'; end if;
    v_balance := v_balance + v_amount;
    update public.wallets set balance=v_balance, updated_at=now() where user_id=v_request.user_id;
    insert into public.credit_transactions(user_id,amount,balance_after,transaction_type,description,reference_id)
    values(v_request.user_id,v_amount,v_balance,'topup','Top up saldo Rupiah disetujui admin',v_request.id);
  end if;
  update public.topup_requests set status=p_action, reviewed_by=auth.uid(), reviewed_at=now(),
    admin_note=nullif(left(trim(coalesce(p_note,'')),500),'') where id=p_topup_id;
  insert into public.topup_payment_events(topup_request_id,actor_user_id,event_type,note)
  values(p_topup_id,auth.uid(),p_action,nullif(left(trim(coalesce(p_note,'')),500),''));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_save_generation_pricing(p_id uuid, p_provider text, p_model text, p_label text, p_credits bigint, p_enabled boolean, p_config jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare v_id uuid;
begin
  if not private.is_admin() then raise exception 'Admin access required'; end if;
  if p_provider is null or p_model is null or p_label is null then raise exception 'Provider, model, and label are required'; end if;
  if p_credits is null or p_credits < 0 or p_credits > 1000000000 then raise exception 'Harga Rupiah tidak valid'; end if;
  if p_id is null then
    insert into public.generation_pricing(provider,model,label,credits_per_generation,enabled,config)
    values(trim(p_provider),trim(p_model),trim(p_label),p_credits,coalesce(p_enabled,false),coalesce(p_config,'{}'::jsonb))
    returning id into v_id;
  else
    update public.generation_pricing set provider=trim(p_provider),model=trim(p_model),label=trim(p_label),
      credits_per_generation=p_credits,enabled=coalesce(p_enabled,false),config=coalesce(p_config,'{}'::jsonb),updated_at=now()
      where id=p_id returning id into v_id;
    if v_id is null then raise exception 'Pricing entry not found'; end if;
  end if;
  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_save_platform_setting(p_key text, p_value jsonb, p_description text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
begin
  if not private.is_admin() then raise exception 'Admin access required'; end if;
  if p_key is null or length(trim(p_key)) < 2 or length(p_key) > 80 then raise exception 'Invalid setting key'; end if;
  insert into public.platform_settings(key,value,description,updated_by,updated_at)
  values (trim(p_key), coalesce(p_value,'{}'::jsonb), p_description, auth.uid(), now())
  on conflict (key) do update set value=excluded.value, description=excluded.description, updated_by=excluded.updated_by, updated_at=now();
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_affiliate_status(p_affiliate_user_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then raise exception 'Akses admin diperlukan'; end if;
  if p_status not in ('active','disabled') then raise exception 'Status affiliate tidak valid'; end if;
  update public.affiliate_accounts
     set status = p_status, updated_at = now()
   where user_id = p_affiliate_user_id;
  if not found then raise exception 'Akun affiliate tidak ditemukan'; end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_user_status(p_user_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then raise exception 'Akses admin diperlukan'; end if;
  if p_status not in ('active','restricted','disabled') then raise exception 'Status tidak valid'; end if;
  if p_user_id = auth.uid() then raise exception 'Admin tidak dapat mengubah status akunnya sendiri'; end if;
  update public.profiles set status = p_status, updated_at = now()
  where id = p_user_id and role = 'user';
  if not found then raise exception 'Pelanggan tidak ditemukan'; end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_affiliate_settings(p_enabled boolean, p_commission_percent numeric, p_contact_username text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_contact text;
begin
  if not private.is_admin() then raise exception 'Akses admin diperlukan'; end if;
  if p_enabled is null or p_commission_percent is null or p_commission_percent < 0 or p_commission_percent > 100 then
    raise exception 'Pengaturan komisi tidak valid';
  end if;
  v_contact := regexp_replace(trim(coalesce(p_contact_username, '')), '^@', '');
  if v_contact !~ '^[A-Za-z0-9_]{5,32}$' then raise exception 'Username admin tidak valid'; end if;

  insert into public.affiliate_settings(key, enabled, commission_percent, contact_username, updated_by, updated_at)
  values ('program', p_enabled, p_commission_percent, v_contact, auth.uid(), now())
  on conflict (key) do update set
    enabled = excluded.enabled,
    commission_percent = excluded.commission_percent,
    contact_username = excluded.contact_username,
    updated_by = excluded.updated_by,
    updated_at = now();
end;
$function$
;

CREATE OR REPLACE FUNCTION public.affiliate_bind_referral(p_referred_user_id uuid, p_referral_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_referrer_user_id uuid;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_referred_user_id is null or nullif(trim(p_referral_code), '') is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_input');
  end if;
  if not exists (select 1 from public.affiliate_settings where key = 'program' and enabled = true) then
    return jsonb_build_object('ok', false, 'reason', 'program_disabled');
  end if;

  select user_id into v_referrer_user_id
  from public.affiliate_accounts
  where upper(referral_code) = upper(trim(p_referral_code))
    and status = 'active'
  limit 1;

  if v_referrer_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'referral_not_found');
  end if;
  if v_referrer_user_id = p_referred_user_id then
    return jsonb_build_object('ok', false, 'reason', 'self_referral');
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_referred_user_id and role = 'user' and status = 'active'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'referred_user_not_eligible');
  end if;

  insert into public.affiliate_referrals(referrer_user_id, referred_user_id, referral_code)
  values (v_referrer_user_id, p_referred_user_id, upper(trim(p_referral_code)))
  on conflict (referred_user_id) do nothing;

  if exists (select 1 from public.affiliate_referrals where referred_user_id = p_referred_user_id and referrer_user_id = v_referrer_user_id) then
    return jsonb_build_object('ok', true, 'referrer_user_id', v_referrer_user_id);
  end if;
  return jsonb_build_object('ok', false, 'reason', 'referral_already_bound');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.bot_rennn_debit(p_user_id uuid, p_credits bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ begin return private.bot_rennn_debit(p_user_id,p_credits); end; $function$
;

CREATE OR REPLACE FUNCTION public.bot_rennn_refund(p_user_id uuid, p_credits bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ begin return private.bot_rennn_refund(p_user_id,p_credits); end; $function$
;

CREATE OR REPLACE FUNCTION public.casaku_confirm_topup(p_transaction_id text, p_paid_amount bigint, p_paid_at timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_request public.topup_requests%rowtype;
  v_balance bigint;
  v_credit bigint;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if nullif(trim(p_transaction_id), '') is null or p_paid_amount is null or p_paid_amount <= 0 then
    raise exception 'Invalid payment data';
  end if;

  select * into v_request
  from public.topup_requests
  where payment_method = 'casaku_qris'
    and payment_reference = p_transaction_id
  for update;

  if not found then
    raise exception 'Top up transaction not found';
  end if;

  if v_request.status = 'approved' then
    return jsonb_build_object('ok', true, 'already_processed', true);
  end if;
  if v_request.status <> 'pending' then
    raise exception 'Top up is not pending';
  end if;
  if v_request.amount_idr <> p_paid_amount then
    raise exception 'Paid amount mismatch';
  end if;

  v_credit := coalesce(v_request.credits_requested, v_request.amount_idr);
  if v_credit <= 0 then raise exception 'Invalid credit amount'; end if;

  select balance into v_balance
  from public.wallets
  where user_id = v_request.user_id
  for update;

  if not found then raise exception 'Customer wallet not found'; end if;

  v_balance := v_balance + v_credit;
  update public.wallets
  set balance = v_balance, updated_at = now()
  where user_id = v_request.user_id;

  insert into public.credit_transactions(
    user_id, amount, balance_after, transaction_type, description, reference_id
  ) values (
    v_request.user_id, v_credit, v_balance, 'topup',
    'Top up otomatis QRIS Casaku', v_request.id
  );

  update public.topup_requests
  set status = 'approved',
      reviewed_at = coalesce(p_paid_at, now()),
      admin_note = 'Pembayaran terverifikasi otomatis oleh Casaku'
  where id = v_request.id;

  insert into public.topup_payment_events(
    topup_request_id, actor_user_id, event_type, note
  ) values (
    v_request.id, null, 'approved', 'Webhook Casaku: pembayaran terverifikasi'
  );

  return jsonb_build_object(
    'ok', true,
    'already_processed', false,
    'topup_id', v_request.id,
    'user_id', v_request.user_id,
    'credited', v_credit,
    'balance_after', v_balance
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.profiles (id, display_name, role)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), 'user')
  on conflict (id) do nothing;
  insert into public.wallets (user_id, balance)
  values (new.id, 0)
  on conflict (user_id) do nothing;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.sml_create_generation_job(p_user_id uuid, p_chat_id bigint, p_model text, p_label text, p_prompt text, p_price bigint, p_cost bigint, p_payload jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text;
  v_status text;
  v_balance bigint;
  v_charged bigint;
  v_job public.generation_jobs%rowtype;
begin
  if p_price <= 0 or p_cost < 0 or p_idempotency_key is null or length(p_idempotency_key) < 8 then
    raise exception 'invalid_generation_pricing';
  end if;
  select role,status into v_role,v_status from public.profiles where id=p_user_id;
  if not found or v_status <> 'active' or v_role not in ('admin','user') then
    raise exception 'account_not_active';
  end if;

  select * into v_job from public.generation_jobs
   where provider='sml' and idempotency_key=p_idempotency_key;
  if found then
    return jsonb_build_object('job_id',v_job.id,'existing',true,'status',v_job.status,
      'provider_job_id',v_job.provider_job_id,'balance_after',null,'charged',v_job.credits_charged);
  end if;

  if v_role='admin' then
    select balance into v_balance from public.wallets where user_id=p_user_id;
    v_charged := 0;
  else
    update public.wallets set balance=balance-p_price, updated_at=now()
      where user_id=p_user_id and balance>=p_price
      returning balance into v_balance;
    if not found then raise exception 'insufficient_balance'; end if;
    v_charged := p_price;
  end if;

  insert into public.generation_jobs(
    user_id,platform,provider,model,model_label,prompt,status,credits_charged,
    input_media,provider_cost_idr,profit_idr,telegram_chat_id,idempotency_key
  ) values (
    p_user_id,'telegram','sml',p_model,p_label,p_prompt,'queued',v_charged,
    coalesce(p_payload,'{}'::jsonb),p_cost,v_charged-p_cost,p_chat_id,p_idempotency_key
  ) returning * into v_job;

  if v_charged>0 then
    insert into public.credit_transactions(user_id,amount,balance_after,transaction_type,description,reference_id)
    values(p_user_id,-v_charged,v_balance,'generation','Generate SML '||p_label||' ('||p_model||')',v_job.id);
  end if;

  return jsonb_build_object('job_id',v_job.id,'existing',false,'status',v_job.status,
    'balance_after',v_balance,'charged',v_charged);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.sml_refund_generation_job(p_job_id uuid, p_error text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_job public.generation_jobs%rowtype;
  v_balance bigint;
begin
  update public.generation_jobs
     set status='failed', error_message=left(coalesce(p_error,'SML generation failed'),500),
         completed_at=now(), refunded_at=case when credits_charged>0 then now() else refunded_at end
   where id=p_job_id and provider='sml' and status not in ('completed','cancelled')
     and refunded_at is null
   returning * into v_job;
  if not found then
    return jsonb_build_object('refunded',false,'reason','already_final_or_refunded');
  end if;
  if v_job.credits_charged>0 then
    select public.bot_rennn_refund(v_job.user_id,v_job.credits_charged) into v_balance;
    insert into public.credit_transactions(user_id,amount,balance_after,transaction_type,description,reference_id)
    values(v_job.user_id,v_job.credits_charged,v_balance,'refund','Refund SML: '||coalesce(v_job.model_label,v_job.model),v_job.id);
  end if;
  return jsonb_build_object('refunded',true,'balance_after',v_balance,'amount',v_job.credits_charged);
end;
$function$
;

DROP TRIGGER IF EXISTS affiliate_commission_after_topup ON public.credit_transactions;
CREATE TRIGGER affiliate_commission_after_topup AFTER INSERT ON public.credit_transactions FOR EACH ROW EXECUTE FUNCTION private.on_topup_credit_transaction();


CREATE SCHEMA IF NOT EXISTS migration_archive;
CREATE TABLE IF NOT EXISTS migration_archive.runs (
  id bigserial PRIMARY KEY,
  migration_key text NOT NULL UNIQUE,
  completed_at timestamptz NOT NULL DEFAULT now(),
  counts jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS migration_archive.storage_buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  is_public boolean NOT NULL DEFAULT false,
  migrated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS auth.identities (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_id text NOT NULL,
  identity_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_sign_in_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  UNIQUE(provider, provider_id)
);
