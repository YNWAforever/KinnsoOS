-- Redact copies retained in idempotency receipts when an account explicitly
-- deletes its Spaces chats or working creator drafts. This migration changes
-- function definitions only: it does not erase any existing account data.
-- Opaque actor/request/digest markers remain to reject stale retries. Public
-- snapshots, guide metadata, attestations, Studio and legacy records retain
-- their separate request/review workflows.
DO $migration$
DECLARE
  target regprocedure;
  definition text;
  anchor text;
  replacement text;
BEGIN
  -- Preserve signatures, validation, locks, owners, ACLs and function settings.
  FOREACH target IN ARRAY ARRAY[
    'public.chat_append_message(uuid,uuid,text,text,text,jsonb)'::regprocedure,
    'public.chat_append_message(uuid,uuid,text,text,text,jsonb,jsonb)'::regprocedure,
    'kinnso_internal.legacy_save_kinnso_guide_draft(uuid,integer,uuid,jsonb)'::regprocedure,
    'kinnso_internal.legacy_publish_kinnso_guide_draft(uuid,integer,uuid)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(target);
    anchor := 'return prior.result;';
    IF position('privacyErased' in definition) > 0
      OR (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1 THEN
      RAISE EXCEPTION 'privacy_receipt_guard_definition_drift: %', target;
    END IF;
    replacement := 'if prior.result ? ''privacyErased'' then raise exception ''idempotency_conflict''; end if; return prior.result;';
    EXECUTE replace(definition,anchor,replacement);
  END LOOP;

  target := 'public.kinnso_delete_ai_conversations()'::regprocedure;
  definition := pg_get_functiondef(target);
  anchor := 'delete from kinnso_internal.chat_turn_budget where actor_id = v_actor;';
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1
    OR position('privacyErased' in definition) > 0 THEN
    RAISE EXCEPTION 'privacy_chat_delete_definition_drift';
  END IF;
  replacement := anchor || $body$
  -- Main messages cascade from spaces; receipts have only an actor FK.
  update kinnso_internal.chat_requests
     set result = jsonb_build_object('privacyErased',true)
   where actor_id = v_actor
     and result is distinct from jsonb_build_object('privacyErased',true);
$body$;
  EXECUTE replace(definition,anchor,replacement);

  target := 'public.kinnso_delete_creator_drafts()'::regprocedure;
  definition := pg_get_functiondef(target);
  anchor := 'get diagnostics v_deleted = row_count;';
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1
    OR position('privacyErased' in definition) > 0 THEN
    RAISE EXCEPTION 'privacy_draft_delete_definition_drift';
  END IF;
  replacement := anchor || $body$
  -- Save receipts contain a full private draft. Publish receipts contain both
  -- a draft and an independent public snapshot; preserve the public snapshot.
  update kinnso_internal.creator_requests
     set result = case when result ? 'draft'
       then (result - 'draft') || jsonb_build_object('privacyErased',true)
       else jsonb_build_object('privacyErased',true) end
   where actor_id = v_actor and (result ? 'payload' or result ? 'draft');
$body$;
  EXECUTE replace(definition,anchor,replacement);
END
$migration$;
