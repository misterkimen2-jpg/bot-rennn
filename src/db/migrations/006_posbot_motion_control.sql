-- Register PosBot Kling 2.6 Standard Motion Control under the provider's verified model ID.
-- The provider developer tariff is stored internally; the customer-facing sale price
-- starts at the previous catalog price (Rp3.000) and remains editable in the admin panel.
UPDATE public.generation_pricing
SET enabled = false,
    config = COALESCE(config, '{}'::jsonb) ||
      jsonb_build_object('catalog_note', 'Legacy model ID replaced by verified motion_control_std.')
WHERE lower(provider) = 'posbot'
  AND lower(model) = 'kling_30_std';

INSERT INTO public.generation_pricing
  (provider, model, label, credits_per_generation, enabled, config)
VALUES
  ('posbot', 'motion_control_std', 'Kling 2.6 Std (30s)', 3000, true,
   '{"category":"Kling 2.6 Motion Control","developer_price_idr":1500,"inputs":[{"name":"image_url","required":true},{"name":"video_url","required":true}],"output":{"quality":"Standard","duration_seconds_max":30},"description":"Transfer gerakan video referensi ke gambar karakter."}'::jsonb)
ON CONFLICT (provider, model) DO UPDATE SET
  label = EXCLUDED.label,
  enabled = true,
  config = COALESCE(public.generation_pricing.config, '{}'::jsonb) || EXCLUDED.config,
  updated_at = now();
