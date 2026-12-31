-- Register the six selected Nijiage models in Kosting PostgreSQL.
-- New rows are enabled as the owner already approved these models in the admin panel.
-- Existing admin activation flags and edited sale prices are preserved.
INSERT INTO public.generation_pricing
  (provider, model, label, credits_per_generation, enabled, config, updated_at)
VALUES
  ('nijiage','minimax-h3-线路5','MiniMax H3',7000,true,
   '{"category":"MiniMax H3","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_media","type":"media","required":false}],"output":{"resolution":"provider_default","duration":"provider_default"},"provider_cost_idr":1108,"gross_margin_idr":5892,"currency":"IDR","catalog_source":"nijiage","integration":"nijiage","prompt_max_chars":14000}'::jsonb,now()),
  ('nijiage','muye-happywan-720p','HappyWan 45s 720p',11500,true,
   '{"category":"HappyWan","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_media","type":"media","required":false}],"output":{"resolution":"720p","duration":45},"provider_cost_idr":5538,"gross_margin_idr":5962,"currency":"IDR","catalog_source":"nijiage","integration":"nijiage","prompt_max_chars":14000}'::jsonb,now()),
  ('nijiage','muye-seedance-2.6-flash-1080p','Seedance 2.6 Flash 1080p',12500,true,
   '{"category":"Seedance 2.6 Flash","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_media","type":"media","required":false}],"output":{"resolution":"1080p","duration":30},"provider_cost_idr":6368,"gross_margin_idr":6132,"currency":"IDR","catalog_source":"nijiage","integration":"nijiage","prompt_max_chars":14000}'::jsonb,now()),
  ('nijiage','muye-seedance-2.6-1080p','Seedance 2.6 1080p',13000,true,
   '{"category":"Seedance 2.6","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_media","type":"media","required":false}],"output":{"resolution":"1080p","duration":30},"provider_cost_idr":6922,"gross_margin_idr":6078,"currency":"IDR","catalog_source":"nijiage","integration":"nijiage","prompt_max_chars":14000}'::jsonb,now()),
  ('nijiage','seedance-2.5-line-e','Seedance 2.5 E 720p',15500,true,
   '{"category":"Seedance 2.5 E","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_media","type":"media","required":false}],"output":{"resolution":"720p","duration":5},"provider_cost_idr":9691,"gross_margin_idr":5809,"currency":"IDR","catalog_source":"nijiage","integration":"nijiage","prompt_max_chars":14000}'::jsonb,now()),
  ('nijiage','kling-v4.5-preview-line-t1080','Kling 4.5 Preview 1080p',11000,true,
   '{"category":"Kling 4.5","inputs":[{"name":"prompt","type":"text","required":true,"max_length":5000},{"name":"reference_images","type":"image","required":false,"max_items":10}],"output":{"resolution":"1080p","duration":"4-45s","aspect_ratios":["16:9","9:16","1:1","4:3"]},"provider_cost_idr":4986,"provider_cost_cny":1.8,"exchange_rate_cny_idr":2770.15,"gross_margin_idr":6014,"currency":"IDR","catalog_source":"nijiage","integration":"nijiage","prompt_max_chars":5000}'::jsonb,now())
ON CONFLICT (provider,model) DO UPDATE SET
  label = EXCLUDED.label,
  config = COALESCE(public.generation_pricing.config,'{}'::jsonb) || EXCLUDED.config,
  updated_at = now();
