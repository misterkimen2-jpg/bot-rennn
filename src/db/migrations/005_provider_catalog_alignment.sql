-- Align the customer catalog with the live provider catalog.
-- kling_30_std was exposed as a PosBot model but the live /models endpoint
-- returned no matching entry. Do not silently reroute it to SML: SML has no
-- corresponding Kling model type. Keep the row/pricing for audit, but disable it.
UPDATE public.generation_pricing
SET enabled = false,
    config = COALESCE(config, '{}'::jsonb) ||
      jsonb_build_object(
        'catalog_note',
        'Disabled: model ID was not present in the live PosBot catalog. Re-enable only after provider verification.'
      ),
    updated_at = now()
WHERE lower(provider) = 'posbot'
  AND lower(model) = 'kling_30_std'
  AND enabled IS DISTINCT FROM false;
