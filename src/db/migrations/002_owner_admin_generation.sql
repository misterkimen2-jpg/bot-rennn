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
  v_is_owner boolean := false;
  v_job public.generation_jobs%rowtype;
begin
  if p_price <= 0 or p_cost < 0 or p_idempotency_key is null or length(p_idempotency_key) < 8 then
    raise exception 'invalid_generation_pricing';
  end if;
  select role,status into v_role,v_status from public.profiles where id=p_user_id;
  if not found or v_status <> 'active' or v_role not in ('admin','user') then
    raise exception 'account_not_active';
  end if;

  select exists (
    select 1 from public.telegram_accounts
    where user_id=p_user_id and telegram_user_id=1732799825
  ) into v_is_owner;

  select * into v_job from public.generation_jobs
   where provider='sml' and idempotency_key=p_idempotency_key;
  if found then
    return jsonb_build_object('job_id',v_job.id,'existing',true,'status',v_job.status,
      'provider_job_id',v_job.provider_job_id,'balance_after',null,'charged',v_job.credits_charged);
  end if;

  if v_role='admin' or v_is_owner then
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
$function$;
