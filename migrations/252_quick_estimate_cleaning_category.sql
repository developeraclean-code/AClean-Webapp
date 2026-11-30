-- Keep company cleaning offers separate from generic Jasa Lain history.
-- Apply after 251_quick_estimate_history.sql when this feature is released.
BEGIN;

ALTER TABLE public.quick_estimate_history
  DROP CONSTRAINT IF EXISTS quick_estimate_history_category_check;
ALTER TABLE public.quick_estimate_history
  ADD CONSTRAINT quick_estimate_history_category_check
  CHECK (category IN ('install', 'pipe', 'sparepart', 'otherService', 'cleaning'));

COMMIT;
