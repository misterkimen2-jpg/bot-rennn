-- BOT RENNN: restore both approved video catalogs in Kosting PostgreSQL.
-- Restore the previously approved PosBot customer prices as well.
-- The one model absent from the last verified provider catalog remains disabled.
INSERT INTO public.generation_pricing AS current_row
  (provider, model, label, credits_per_generation, enabled, config)
VALUES
  ('posbot','wan3_ref_720p_30s','WAN 3.0 720p · 30 detik',10000,true,
   '{"category":"WAN 3.0","inputs":[{"name":"prompt","required":true},{"name":"image_urls","min":0,"max":9},{"name":"video_urls","min":0,"max":5}],"output":{"resolution":"720p","duration_seconds":30}}'::jsonb),
  ('posbot','kling4_ref_720p_15s','Kling 4.0 720p · 15 detik',7000,true,
   '{"category":"Kling 4.0","inputs":[{"name":"prompt","required":true},{"name":"image_urls","min":1,"max":10},{"name":"video_urls","min":0,"max":5}],"output":{"resolution":"720p","duration_seconds":15}}'::jsonb),
  ('posbot','happywan_ref_720p_30s','HappyWan 720p · 30 detik',13000,true,
   '{"category":"HappyWan","inputs":[{"name":"prompt","required":true},{"name":"image_urls","min":1,"max":50}],"output":{"resolution":"720p","duration_seconds":30}}'::jsonb),
  ('posbot','happywan_ref_480p_30s','HappyWan 480p · 30 detik',10000,true,
   '{"category":"HappyWan","inputs":[{"name":"prompt","required":true},{"name":"image_urls","min":1,"max":50}],"output":{"resolution":"480p","duration_seconds":30}}'::jsonb),
  ('posbot','happywan_ref_720p_45s','HappyWan 720p · 45 detik',15000,true,
   '{"category":"HappyWan","inputs":[{"name":"prompt","required":true},{"name":"image_urls","min":1,"max":50}],"output":{"resolution":"720p","duration_seconds":45}}'::jsonb),
  ('posbot','happywan_ref_480p_45s','HappyWan 480p · 45 detik',13000,true,
   '{"category":"HappyWan","inputs":[{"name":"prompt","required":true},{"name":"image_urls","min":1,"max":50}],"output":{"resolution":"480p","duration_seconds":45}}'::jsonb),
  ('posbot','happywan_480p_25s','HappyWan 480p · 25 detik',5000,false,
   '{"category":"HappyWan","inputs":[{"name":"prompt","required":true},{"name":"image_url","required":true}],"output":{"resolution":"480p","duration_seconds":25},"catalog_note":"Belum tersedia pada katalog layanan saat verifikasi terakhir; nonaktif sampai terverifikasi."}'::jsonb),
  ('posbot','sd26_720p_30s','Seedance 2.6 720p · 30 detik',15000,true,
   '{"category":"Seedance 2.6","inputs":[{"name":"mode","required":true},{"name":"prompt","required":true},{"name":"image_urls","min":0,"max":10}],"output":{"resolution":"720p","duration_seconds":30}}'::jsonb),
  ('posbot','kling_30_std','Kling Standard · hingga 30 detik',3000,true,
   '{"category":"Kling Standard","inputs":[{"name":"image_url","required":true},{"name":"video_url","required":true}],"output":{"duration_seconds":30}}'::jsonb),
  ('posbot','upscale_video','Video Upscaler · hingga 4K',3000,true,
   '{"category":"Video Upscaler","inputs":[{"name":"video_url","required":true}],"output":{"max_resolution":"4K"}}'::jsonb)
ON CONFLICT (provider, model) DO UPDATE SET
  label = CASE WHEN current_row.label IS NULL OR btrim(current_row.label) = '' THEN EXCLUDED.label ELSE current_row.label END,
  credits_per_generation = CASE
    WHEN current_row.credits_per_generation <= 0
    THEN EXCLUDED.credits_per_generation
    ELSE current_row.credits_per_generation
  END,
  config = CASE
    WHEN COALESCE(current_row.config->>'category','') = ''
    THEN EXCLUDED.config
    ELSE current_row.config
  END,
  updated_at = now();

-- Prices are the previously approved customer prices; provider costs are internal only.
-- Previously approved variants are restored active. Existing admin prices and enabled flags are preserved.
INSERT INTO public.generation_pricing AS current_row
  (provider, model, label, credits_per_generation, enabled, config)
VALUES
  ('sml','wan-3.0-720p','WAN 3.0 Premium 720p',12000,true,
   '{"integration":"sml","family":"wan3","sml_type":"wan-3.0","resolution":"720p","duration_options":[5,15,25,30],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":7000,"category":"WAN 3.0 Premium","prompt_max_chars":14000}'::jsonb),
  ('sml','wan-3.0-1080p','WAN 3.0 Premium 1080p',12000,true,
   '{"integration":"sml","family":"wan3","sml_type":"wan-3.0","resolution":"1080p","duration_options":[5,15,25,30],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":7000,"category":"WAN 3.0 Premium","prompt_max_chars":14000}'::jsonb),
  ('sml','seedance-2.5-vip-720p','Seedance 2.5 VIP 720p',19500,true,
   '{"integration":"sml","family":"seedance_vip","sml_type":"seedance-2.5-vip","resolution":"720p","duration_min":5,"duration_max":30,"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":14500,"category":"Seedance 2.5 VIP","prompt_max_chars":14000}'::jsonb),
  ('sml','seedance-2.5-vip-1080p','Seedance 2.5 VIP 1080p',19500,true,
   '{"integration":"sml","family":"seedance_vip","sml_type":"seedance-2.5-vip","resolution":"1080p","duration_min":5,"duration_max":30,"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":14500,"category":"Seedance 2.5 VIP","prompt_max_chars":14000}'::jsonb),
  ('sml','seedance-flash-720p','Seedance 2.5 Flash VIP 720p',17000,true,
   '{"integration":"sml","family":"seedance_flash","sml_type":"seedance-flash","resolution":"720p","duration_min":5,"duration_max":30,"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":12000,"category":"Seedance 2.5 Flash VIP","prompt_max_chars":14000}'::jsonb),
  ('sml','happy-wan-480p','HappyWan VIP 480p',11000,true,
   '{"integration":"sml","family":"happywan","sml_type":"happy-wan","resolution":"480p","duration_options":[5,15,25,30,35,45],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":6000,"category":"HappyWan VIP","prompt_max_chars":14000}'::jsonb),
  ('sml','happy-wan-720p','HappyWan VIP 720p',15000,true,
   '{"integration":"sml","family":"happywan","sml_type":"happy-wan","resolution":"720p","duration_options":[5,15,25,30,35,45],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":10000,"category":"HappyWan VIP","prompt_max_chars":14000}'::jsonb),
  ('sml','happy-wan-1080p','HappyWan VIP 1080p',20000,true,
   '{"integration":"sml","family":"happywan","sml_type":"happy-wan","resolution":"1080p","duration_options":[5,15,25,30,35,45],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":15000,"category":"HappyWan VIP","prompt_max_chars":14000}'::jsonb),
  ('sml','happy-wan-prime-480p','HappyWan Prime 480p',11500,true,
   '{"integration":"sml","family":"happywan_prime","sml_type":"happy-wan-prime","resolution":"480p","duration_options":[5,15,25,30,35,45],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":6500,"category":"HappyWan Prime","prompt_max_chars":14000}'::jsonb),
  ('sml','happy-wan-prime-720p','HappyWan Prime 720p',18000,true,
   '{"integration":"sml","family":"happywan_prime","sml_type":"happy-wan-prime","resolution":"720p","duration_options":[5,15,25,30,35,45],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":13000,"category":"HappyWan Prime","prompt_max_chars":14000}'::jsonb),
  ('sml','happy-wan-prime-1080p','HappyWan Prime 1080p',22000,true,
   '{"integration":"sml","family":"happywan_prime","sml_type":"happy-wan-prime","resolution":"1080p","duration_options":[5,15,25,30,35,45],"aspect_ratio_options":["16:9","9:16","1:1","4:3","3:4"],"provider_cost_idr":17000,"category":"HappyWan Prime","prompt_max_chars":14000}'::jsonb)
ON CONFLICT (provider, model) DO UPDATE SET
  label = CASE WHEN current_row.label IS NULL OR btrim(current_row.label) = '' THEN EXCLUDED.label ELSE current_row.label END,
  credits_per_generation = CASE
    WHEN current_row.credits_per_generation <= 0
    THEN EXCLUDED.credits_per_generation
    ELSE public.generation_pricing.credits_per_generation
  END,
  config = CASE
    WHEN COALESCE(current_row.config->>'integration','') <> 'sml'
      OR COALESCE(public.generation_pricing.config->>'family','') = ''
    THEN EXCLUDED.config
    ELSE public.generation_pricing.config
  END,
  updated_at = now();
