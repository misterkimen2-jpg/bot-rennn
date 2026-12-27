-- Add SML Seedance 2.6 catalog variants from the current API documentation.
-- Prices are intentionally zero and rows disabled until the admin sets customer-facing prices.
-- SML's displayed account balance is provider wallet balance, not BOT RENNN customer pricing.
INSERT INTO public.generation_pricing
  (provider, model, label, credits_per_generation, enabled, config)
VALUES
  ('sml','seedance-2.6-720p','Seedance 2.6 720p',0,false,
   '{"integration":"sml","family":"seedance_26","sml_type":"seedance-2.6","resolution":"720p","duration_min":5,"duration_max":30,"aspect_ratio_options":["16:9","9:16","1:1","3:4","4:3","21:9","4:5"],"provider_cost_idr":14700,"category":"Seedance 2.6","prompt_max_chars":14000,"image_limit":30,"video_limit":10,"audio_limit":10,"video_reference_total_seconds":30}'::jsonb),
  ('sml','seedance-2.6-flash-720p','Seedance 2.6 Flash 720p',0,false,
   '{"integration":"sml","family":"seedance_26_flash","sml_type":"seedance-2.6-flash","resolution":"720p","duration_min":5,"duration_max":30,"aspect_ratio_options":["16:9","9:16","1:1","3:4","4:3","21:9","4:5"],"provider_cost_idr":12000,"category":"Seedance 2.6 Flash","prompt_max_chars":14000,"image_limit":10,"video_limit":5,"audio_limit":5,"video_reference_total_seconds":30}'::jsonb),
  ('sml','seedance-2.6-flash-1080p','Seedance 2.6 Flash 1080p',0,false,
   '{"integration":"sml","family":"seedance_26_flash","sml_type":"seedance-2.6-flash","resolution":"1080p","duration_min":5,"duration_max":30,"aspect_ratio_options":["16:9","9:16","1:1","3:4","4:3","21:9","4:5"],"provider_cost_idr":13800,"category":"Seedance 2.6 Flash","prompt_max_chars":14000,"image_limit":10,"video_limit":5,"audio_limit":5,"video_reference_total_seconds":30}'::jsonb)
ON CONFLICT (provider, model) DO NOTHING;
