-- Business version conflicts require a new user decision, not a transaction retry.
-- PostgREST 14 retries SQLSTATE 40001 indefinitely, exhausting its connection pool.
-- Preserve the installed function bodies, ACLs, owners and SECURITY DEFINER settings.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

DO $migration$
DECLARE
  target record;
  definition text;
  patched integer := 0;
BEGIN
  FOR target IN
    SELECT p.oid, p.proowner, p.proacl, p.prosecdef, p.proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
      AND p.proname = ANY (ARRAY[
        'save_keep_note', 'delete_keep_note', 'guard_deleted_keep_note',
        'save_schedule_note_review_rows', 'withdraw_schedule_note_team',
        'save_schedule_note_review_rows_flexible', 'confirm_schedule_note_jobs_flexible',
        'withdraw_schedule_note_team_flexible', 'maintenance_autolog_atomic_260',
        'save_invoice_voucher_241', 'revert_invoice_unpaid_atomic',
        'approve_invoice_atomic', 'create_team_split_atomic', 'save_schedule_note_block',
        'confirm_schedule_note_team', 'consolidate_invoices_atomic',
        'record_group_payment_atomic', 'resolve_ara_review', 'save_schedule_plan',
        'save_wa_followup'
      ])
      AND p.prosrc ~* $pattern$\mERRCODE\s*=\s*'40001'$pattern$
  LOOP
    definition := pg_get_functiondef(target.oid);
    definition := regexp_replace(definition,
      $pattern$\mERRCODE\s*=\s*'40001'$pattern$, 'ERRCODE = ''PT409''', 'gi');
    EXECUTE definition;
    IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = target.oid
      AND ROW(p.proowner, p.proacl, p.prosecdef, p.proconfig)
        IS DISTINCT FROM ROW(target.proowner, target.proacl, target.prosecdef, target.proconfig)) THEN
      RAISE EXCEPTION 'Function security metadata changed for OID %', target.oid;
    END IF;
    patched := patched + 1;
  END LOOP;
  RAISE NOTICE 'Business conflict functions patched: %', patched;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
