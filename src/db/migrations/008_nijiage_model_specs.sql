-- Nijiage model-specific constraints from the user's Model Plaza documentation.
-- Preserve owner-selected sale prices and enabled flags.
INSERT INTO public.generation_pricing
(provider,model,label,credits_per_generation,enabled,config,updated_at)
VALUES
('nijiage','minimax-h3-线路5','MiniMax H3',7000,true,
 '{"category":"MiniMax H3","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_images","type":"image","required":false,"max_items":9},{"name":"reference_videos","type":"video","required":false,"max_items":3},{"name":"reference_audios","type":"audio","required":false,"max_items":3}],"output":{"resolution":"768p","duration_options":[4,6,8,15,20,30]},"supports_first_last_frames":true,"catalog_source":"nijiage","integration":"nijiage","provider_cost_idr":1108,"gross_margin_idr":5892,"currency":"IDR"}'::jsonb,now()),
('nijiage','muye-happywan-720p','HappyWan 45s 720p',11500,true,
 '{"category":"HappyWan","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_images","type":"image","required":false,"max_items":50},{"name":"reference_videos","type":"video","required":false,"max_items":10},{"name":"reference_audios","type":"audio","required":false,"max_items":10}],"output":{"resolution":"720p","duration":"5-45s"},"supports_first_last_frames":true,"max_video_audio_items":20,"max_total_media":70,"prompt_max_chars":20000,"catalog_source":"nijiage","integration":"nijiage","provider_cost_idr":5538,"gross_margin_idr":5962,"currency":"IDR"}'::jsonb,now()),
('nijiage','muye-seedance-2.6-flash-1080p','Seedance 2.6 Flash 1080p',12500,true,
 '{"category":"Seedance 2.6 Flash","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_images","type":"image","required":false,"max_items":10},{"name":"reference_videos","type":"video","required":false,"max_items":5},{"name":"reference_audios","type":"audio","required":false,"max_items":5}],"output":{"resolution":"1080p","duration":"4-30s"},"supports_first_last_frames":true,"prompt_max_chars":20000,"catalog_source":"nijiage","integration":"nijiage","provider_cost_idr":6368,"gross_margin_idr":6132,"currency":"IDR"}'::jsonb,now()),
('nijiage','muye-seedance-2.6-1080p','Seedance 2.6 1080p',13000,true,
 '{"category":"Seedance 2.6","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_images","type":"image","required":false,"max_items":30},{"name":"reference_videos","type":"video","required":false,"max_items":10},{"name":"reference_audios","type":"audio","required":false,"max_items":10}],"output":{"resolution":"1080p","duration":"4-30s"},"supports_first_last_frames":true,"prompt_max_chars":20000,"catalog_source":"nijiage","integration":"nijiage","provider_cost_idr":6922,"gross_margin_idr":6078,"currency":"IDR"}'::jsonb,now()),
('nijiage','seedance-2.5-line-e','Seedance 2.5 E 720p',15500,true,
 '{"category":"Seedance 2.5 E","inputs":[{"name":"prompt","type":"text","required":true},{"name":"reference_images","type":"image","required":false,"max_items":30},{"name":"reference_audios","type":"audio","required":false,"max_items":10}],"output":{"resolution":"720p","duration":"4-30s"},"supports_first_last_frames":false,"catalog_source":"nijiage","integration":"nijiage","provider_cost_idr":9691,"gross_margin_idr":5809,"currency":"IDR"}'::jsonb,now())
ON CONFLICT (provider,model) DO UPDATE SET
 label=EXCLUDED.label,
 config=COALESCE(public.generation_pricing.config,'{}'::jsonb) || EXCLUDED.config,
 updated_at=now();
