-- Correct Nijiage model-specific output capabilities from the user's Model Plaza notes.
-- Do not invent missing capabilities. Models with unresolved provider availability/docs stay disabled.
UPDATE public.generation_pricing
SET config = COALESCE(config,'{}'::jsonb) || jsonb_build_object(
  'output', COALESCE(config->'output','{}'::jsonb) || jsonb_build_object('aspect_ratios', jsonb_build_array('16:9','9:16')),
  'prompt_max_chars', 7000,
  'supports_first_last_frames', true,
  'frame_duration_options', jsonb_build_array(4,6,8),
  'image_limits_by_duration', '{"4":8,"6":8,"8":8,"15":7,"20":9,"30":9}'::jsonb,
  'availability_status', 'pending_live_verification'
),
updated_at = now()
WHERE provider='nijiage' AND model='minimax-h3-线路5';

UPDATE public.generation_pricing
SET config = COALESCE(config,'{}'::jsonb) || jsonb_build_object(
  'output', COALESCE(config->'output','{}'::jsonb) || jsonb_build_object('resolution','720p','duration','5-45s'),
  'prompt_max_chars', 20000,
  'availability_status', 'pending_live_verification'
),
updated_at = now()
WHERE provider='nijiage' AND model='muye-happywan-720p';

UPDATE public.generation_pricing
SET enabled=false,
    config = COALESCE(config,'{}'::jsonb) || jsonb_build_object(
      'availability_status','offline',
      'availability_note','Provider returned this model as offline/unavailable. Do not auto-substitute another model.'
    ),
    updated_at=now()
WHERE provider='nijiage' AND model='muye-seedance-2.6-flash-1080p';

UPDATE public.generation_pricing
SET config = COALESCE(config,'{}'::jsonb) || jsonb_build_object(
  'output', COALESCE(config->'output','{}'::jsonb) || jsonb_build_object(
    'resolution','1080p',
    'duration','4-30s',
    'aspect_ratios',jsonb_build_array('16:9','9:16','1:1','4:3')
  ),
  'prompt_max_chars',20000,
  'supports_first_last_frames',true,
  'availability_status','pending_live_verification'
),
updated_at=now()
WHERE provider='nijiage' AND model='muye-seedance-2.6-1080p';

UPDATE public.generation_pricing
SET config = COALESCE(config,'{}'::jsonb) || jsonb_build_object(
  'output', COALESCE(config->'output','{}'::jsonb) || jsonb_build_object(
    'resolution','720p',
    'duration','4-30s',
    'aspect_ratios',jsonb_build_array('16:9','9:16','1:1','4:3')
  ),
  'supports_first_last_frames',false,
  'availability_status','pending_live_verification'
),
updated_at=now()
WHERE provider='nijiage' AND model='seedance-2.5-line-e';

-- The exact selected Kling 4.5 Preview 1080p ID/capabilities were not established
-- by the supplied documentation; keep it out of the customer catalog until verified.
UPDATE public.generation_pricing
SET enabled=false,
    config = COALESCE(config,'{}'::jsonb) || jsonb_build_object(
      'availability_status','pending_documentation',
      'availability_note','Exact Model Plaza documentation for this 1080p model ID is not confirmed. Do not expose assumed duration, ratio, or media limits.'
    ),
    updated_at=now()
WHERE provider='nijiage' AND model='kling-v4.5-preview-line-t1080';
