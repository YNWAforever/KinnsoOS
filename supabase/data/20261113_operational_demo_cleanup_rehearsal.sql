-- PROPOSED narrower operational cleanup; NOT authorization to delete production.
-- LOCAL RESTORE ONLY: database kinnso_operational_cleanup_20261113 over Unix socket.
-- Frozen impact: 21 exact roots, 99 rows in 17 tables, including cascades.
-- All 14 guides, 15 creator profiles and 22 Auth identities are retained.
-- Protects all 186 application tables + auth.users with before/after fingerprints.
-- No production/commit option. Future apply requires separately reviewed approval,
-- fresh export/backup/restore, exact child keys and a guarded production script.
-- MD5 detects row drift; backup integrity is verified separately with SHA-256.
-- Preserve ALL guides, creator profiles and Auth identities. Always ROLLBACK.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
\pset pager off
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
do $guard$ begin
 if current_database()<>'kinnso_operational_cleanup_20261113' or inet_server_addr() is not null then raise exception 'CLEANUP_ABORT: dedicated local restore over Unix socket only';end if;
 if (select count(*) from supabase_migrations.schema_migrations)<>280 or (select max(version) from supabase_migrations.schema_migrations)<>'20261113052746' then raise exception 'CLEANUP_ABORT: ledger drift';end if;
end $guard$;
create temp table cleanup_expected(schema_name text,table_name text,before_count int,after_count int,before_hash text,after_hash text,primary key(schema_name,table_name)) on commit drop;
insert into cleanup_expected values
('public','affiliate_network_events',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','affiliate_network_programs',8,8,'a8ac833e1ce2198e4e357c2157045d12','a8ac833e1ce2198e4e357c2157045d12'),
('public','affiliate_partner_links',3,3,'91f8fa61954bb369eb28e497c0f4c43d','91f8fa61954bb369eb28e497c0f4c43d'),
('public','agent_messages',6,6,'14e6d6833f05d85e1aca89ec3d613a1a','14e6d6833f05d85e1aca89ec3d613a1a'),
('kinnso_internal','agent_quota',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','agent_rate_limits',2,2,'05bfa08df8f738d47adb38caa5d9cb58','05bfa08df8f738d47adb38caa5d9cb58'),
('public','article_authors',7,7,'302430b792952af4803976e9ca028a1c','302430b792952af4803976e9ca028a1c'),
('public','article_experience_overrides',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','article_faqs',2,0,'5ea6d3ffa6e16da0097550746c02a7af','d751713988987e9331980363e24189ce'),
('public','article_guide_overrides',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','article_tag_map',1,0,'5c348577c15dc1bfaae8d50b260aff28','d751713988987e9331980363e24189ce'),
('public','article_tag_translations',1,1,'5912970cfc2994b438f172a51352c60f','5912970cfc2994b438f172a51352c60f'),
('public','article_tags',1,1,'fb3f821d57fbff75798f2153f5d6f89c','fb3f821d57fbff75798f2153f5d6f89c'),
('public','article_translations',8,0,'0730c9c2551cfd686d59bb47a74fe0b9','d751713988987e9331980363e24189ce'),
('public','articles',7,0,'d421da28975d3675fa2ed0ebb43e8f0b','d751713988987e9331980363e24189ce'),
('public','booking_events',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','booking_payments',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','booking_requests',2,0,'e7d57ff6317906ae260edf41a2f77dd1','d751713988987e9331980363e24189ce'),
('public','booking_settlements',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','bookings',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','budget_reservations',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','bulk_previews',1,1,'3ef505e44882f78366b659047c694742','3ef505e44882f78366b659047c694742'),
('public','chat_messages',4,4,'3faff009b0243e825a223c40fb07e151','3faff009b0243e825a223c40fb07e151'),
('kinnso_internal','chat_requests',4,4,'71330197e495e30233aa396482c06ba8','71330197e495e30233aa396482c06ba8'),
('public','chat_spaces',1,1,'e8d65bde90594656d8a6d4a62133caf7','e8d65bde90594656d8a6d4a62133caf7'),
('public','chat_threads',1,1,'27e5f91d1cefd0314f694e1b94c950d7','27e5f91d1cefd0314f694e1b94c950d7'),
('kinnso_internal','chat_turn_budget',3,3,'3f94877bd1f5d9d83e1fbed1dac98d64','3f94877bd1f5d9d83e1fbed1dac98d64'),
('public','checkout_rate_limits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','collaboration_reminder_facts',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','community_sessions',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','copilot_messages',6,6,'4621561ba84c2979dc9b12eba127be18','4621561ba84c2979dc9b12eba127be18'),
('public','creator_contribution',7,7,'7ebda3bceefefde84e3dd84826332c93','7ebda3bceefefde84e3dd84826332c93'),
('public','creator_contribution_events',19,19,'d36cd36c4a861ae9998fe50959fe20c2','d36cd36c4a861ae9998fe50959fe20c2'),
('public','creator_dna',7,7,'c39ad0548804c20197ae49d1ffed986a','c39ad0548804c20197ae49d1ffed986a'),
('public','creator_payout_batches',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','creator_payout_decisions',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','creator_payout_settings',1,1,'150226d7db34a67c440f857f7fbe0301','150226d7db34a67c440f857f7fbe0301'),
('public','creator_payouts',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','creator_requests',11,11,'acb9e1943ec06b3628a0f0204fa291b9','acb9e1943ec06b3628a0f0204fa291b9'),
('public','creator_scan_jobs',8,8,'c2054596fa9c91e14114d7f714cd4bd8','c2054596fa9c91e14114d7f714cd4bd8'),
('public','creator_social_handles',14,14,'78fba766b33fa2792bb252eb365cc5b8','78fba766b33fa2792bb252eb365cc5b8'),
('public','creators',15,15,'25d1c8e69f90e2f9487e1ed659d465dc','25d1c8e69f90e2f9487e1ed659d465dc'),
('kinnso_internal','delivery_channels',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','delivery_completions',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','delivery_retry_audit',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','destination_aliases',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','destinations',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','device_acceptance',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_authority_keys',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_derivative_bindings',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_gate',1,1,'e497df5dfccf032849748087a05d1479','e497df5dfccf032849748087a05d1479'),
('kinnso_internal','discovery_guide_markers',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_ingest_permits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_link_challenges',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_maintenance_audit',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','discovery_preferences',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_requests',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_rights_approvals',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_source_checks',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_source_provenance',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_tombstones',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','discovery_used_proofs',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','email_outbox',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','enquiries',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','enquiry_rate_limits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','experience_availability',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','experience_saves',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','experiences',5,0,'8f0ad834e32dd06767572767d631912b','d751713988987e9331980363e24189ce'),
('public','feature_interest_signups',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','funnel_daily',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','guide_drafts',4,4,'13953a74d7d33605ad261d81b8b22175','13953a74d7d33605ad261d81b8b22175'),
('public','guide_saves',1,1,'7af4206cb5c2264e298204aa569be3ff','7af4206cb5c2264e298204aa569be3ff'),
('public','guide_unavailable_dates',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','guide_version_attestations',8,8,'4ebb9bc2452cbce528b29e23d4a76b48','4ebb9bc2452cbce528b29e23d4a76b48'),
('public','guide_versions',1,1,'5a1d54a34e798f3beb0159de8bb54287','5a1d54a34e798f3beb0159de8bb54287'),
('public','guides',14,14,'4bf9c725c816e0f7cafef74c6e35f117','4bf9c725c816e0f7cafef74c6e35f117'),
('kinnso_internal','imports',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','inbox_events',2,2,'423b5c7e7bad800ccd56d0c585f4fc52','423b5c7e7bad800ccd56d0c585f4fc52'),
('public','kinnso_ops_invites',3,3,'e2e1cc185b3b97ae63959c1d2730ff4f','e2e1cc185b3b97ae63959c1d2730ff4f'),
('public','kinnso_ops_members',7,7,'1ca05ed50d422eda5cd8c3335a7e9505','1ca05ed50d422eda5cd8c3335a7e9505'),
('public','kinnso_place_aliases',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','kinnso_place_facts',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','kinnso_place_reports',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','kinnso_trip_media',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','launch_signoffs',6,6,'59443bf1c036b765c96c398bb0fb91d5','59443bf1c036b765c96c398bb0fb91d5'),
('public','match_choices',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','match_runs',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','media_cleanup',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','merchant_applications',1,1,'e79ba674c1a35885dea742ccfb17a24e','e79ba674c1a35885dea742ccfb17a24e'),
('kinnso_internal','merchant_audit',7,0,'124f3b8811662fb4f439432ae9f9c5b8','d751713988987e9331980363e24189ce'),
('kinnso_internal','merchant_branches',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','merchant_budget_transactions',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','merchant_budgets',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','merchant_invitations',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','merchant_links',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','merchant_members',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','merchant_offers',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','merchant_profiles',5,0,'c2ebebaed95ff2196b5b17e9a5b19f0a','d751713988987e9331980363e24189ce'),
('public','merchant_saved_creators',4,0,'9972050269b8fe72403b0c9bbc918993','d751713988987e9331980363e24189ce'),
('public','mission_milestone_submissions',10,0,'d15d055eea7d3b49afd4523f70b55567','d751713988987e9331980363e24189ce'),
('public','mission_milestones',11,0,'9a731856fc4173c888e87a307b9424d9','d751713988987e9331980363e24189ce'),
('public','mission_participants',17,5,'03f9380745cb6b241e58fe3701f538eb','5b6679a9ea3a23f01f40c586a4664d44'),
('public','mission_review_events',2,0,'c863ede32a0c88c9b9ce9c074b103e5c','d751713988987e9331980363e24189ce'),
('public','mission_settlements',7,0,'7ac3e137832c8b7b52a4dd18c99b765c','d751713988987e9331980363e24189ce'),
('public','mission_social_snapshots',4,0,'62d609d630087d4b00a74298ecbddb2d','d751713988987e9331980363e24189ce'),
('public','mission_verification_jobs',5,0,'73120e9d30f344d970744f333af1f0c9','d751713988987e9331980363e24189ce'),
('public','missions',15,8,'8c2e09c7ee87151cd18bfb72f2c500c5','5318375ad602a48e3d5aa848587a81bb'),
('kinnso_internal','monthly_cost_limits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','monthly_cost_reservations',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','notification_mutes',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','notification_outbox',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','notification_preferences',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','notifications',3,3,'3cdcada543cd05691b6de857867d33b9','3cdcada543cd05691b6de857867d33b9'),
('public','offer_claims',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','offer_imports',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','offer_publication_versions',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','offer_publications',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','offer_redemptions',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','ops_audit_log',9,9,'b23fbdf38a38080915bda1b7e7e9df98','b23fbdf38a38080915bda1b7e7e9df98'),
('public','partner_perks',7,7,'38fcc664f430e07d911884e538fb08a0','38fcc664f430e07d911884e538fb08a0'),
('public','payment_events',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','performance_samples',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','perk_redemptions',6,6,'156f457c7bfadd8e4bb9c1242f1b286b','156f457c7bfadd8e4bb9c1242f1b286b'),
('kinnso_internal','pilot_checks',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_collaborations',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_content_intakes',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_events',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_evidence',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_invites',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_participant_audit',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_participants',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','pilot_runs',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','place_merge_audit',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','place_report_audit',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','places',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','privacy_requests',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','reconciliation_cases',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','reconciliation_history',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','requests',5,5,'c06d077357d5686dbeeaccd571631216','c06d077357d5686dbeeaccd571631216'),
('kinnso_internal','review_assignments',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','review_presets',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','review_routing_requests',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','reviews',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','rsvp_rate_limits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','runtime_flags',2,2,'ce308ce49dcbccc2ae7e3afb588f8522','ce308ce49dcbccc2ae7e3afb588f8522'),
('kinnso_internal','scheduled_health',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','seo_redirects',1,1,'8067d7cf6f2805f63a54a7e5db71decb','8067d7cf6f2805f63a54a7e5db71decb'),
('kinnso_internal','service_budgets',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','session_rsvps',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','session_waitlist',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','studio_artifact_versions',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','studio_artifacts',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','studio_evidence_links',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','studio_guide_bindings',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','studio_guide_tombstones',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','studio_handoffs',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','studio_messages',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','studio_requests',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','studio_source_grants',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','studio_sources',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','studio_threads',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','studio_write_permits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','support_audit',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','support_cases',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','support_messages',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','telemetry_receipts',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','testimonials',3,3,'227f33cb896ed59218cd72c497c855eb','227f33cb896ed59218cd72c497c855eb'),
('public','traveler_profiles',3,3,'6da278c49c9585de28e6685057ee8bc6','6da278c49c9585de28e6685057ee8bc6'),
('public','traveller_analytics_events',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','traveller_analytics_ip_rate_limits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','traveller_analytics_rate_limits',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','traveller_events',5,5,'87fe11cd3a9350f6633790158e2d07c4','87fe11cd3a9350f6633790158e2d07c4'),
('public','trip_days',1,1,'617a05b8a7d46c785652bff495f7b4f5','617a05b8a7d46c785652bff495f7b4f5'),
('public','trip_intents',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','trip_overrides',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','trip_progress_heads',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','trip_progress_requests',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','trip_requests',5,5,'124f3b077e4e17b4a782c0821d9bc2a7','124f3b077e4e17b4a782c0821d9bc2a7'),
('public','trip_revisions',5,5,'f676c2c0b7ea6caae6106486e818b7a3','f676c2c0b7ea6caae6106486e818b7a3'),
('kinnso_internal','trip_share_receipts',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','trip_shares',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','trip_stop_progress',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('public','trip_stops',1,1,'e9f535f5fb5d2c76928e512c3888b94a','e9f535f5fb5d2c76928e512c3888b94a'),
('public','trips',1,1,'80cf10e67c2522c3dff0ce526de279c2','80cf10e67c2522c3dff0ce526de279c2'),
('auth','users',22,22,'c03c34064eddc01621b2f9785efcb6e8','c03c34064eddc01621b2f9785efcb6e8'),
('public','worker_launch_reservations',0,0,'d751713988987e9331980363e24189ce','d751713988987e9331980363e24189ce'),
('kinnso_internal','workspace_requests',8,8,'6f58b1cd91224cb7bcc76778934ea418','6f58b1cd91224cb7bcc76778934ea418');
create temp table cleanup_before(schema_name text,table_name text,rows jsonb) on commit drop;
create temp table cleanup_after(like cleanup_before) on commit drop;
create temp table cleanup_roots(table_name text primary key,ids uuid[],expected_count int) on commit drop;
insert into cleanup_roots values
('booking_requests',array['620be727-3c6d-42f3-adc3-e94311f0ff32','a9ef0653-1d63-4355-ba74-7b02f8b85669']::uuid[],2),
('missions',array['2bd7af4f-9455-0ce1-77f3-637882562d02','ae3e5b05-9c23-11e1-5fd1-0d83da5e24f7','73b1656e-2387-ac5c-cc03-bdbb78d8d189','afdad62e-8ddd-814b-4640-47e4d650583b','026258e8-aea2-95bd-7ea3-380d5f688238','2aaefebc-6e65-1746-4d8c-7eb4cef333c3','b36941a1-57b2-4f8b-bd92-f4f2e5df12c5']::uuid[],7),
('merchant_profiles',array['02425dc3-b5c6-4b10-c9cb-fab2118ad58b','04534d55-16f8-95ba-b50e-976fd12a630c','14e65377-ea50-7c58-fd26-bae99d221caa','c1219eec-8da0-d78d-7335-f2785d31187e','ba2f54f4-a494-4ca1-ac7d-b67b7b35eca7']::uuid[],5),
('articles',array['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a4']::uuid[],7);
do $precheck$ declare r record;n int;begin
 for r in select * from cleanup_roots loop
 execute format('select count(*) from public.%I where id=any($1)',r.table_name) into n using r.ids;
 if n<>r.expected_count then raise exception 'CLEANUP_ABORT: root count drift for %',r.table_name;end if;
 end loop;
 if exists(select 1 from public.merchant_profiles where id=any((select ids from cleanup_roots where table_name='merchant_profiles')::uuid[]) and status not in ('archived','paused','suspended')) then raise exception 'CLEANUP_ABORT: active merchant';end if;
 if exists(select 1 from public.missions where id=any((select ids from cleanup_roots where table_name='missions')::uuid[]) and (merchant_profile_id is null or not merchant_profile_id=any((select ids from cleanup_roots where table_name='merchant_profiles')::uuid[]))) then raise exception 'CLEANUP_ABORT: mission ownership changed';end if;
 if exists(select 1 from public.booking_payments) or exists(select 1 from public.bookings) or exists(select 1 from public.creator_payout_batches) or exists(select 1 from public.creator_payouts) then raise exception 'CLEANUP_ABORT: money records present';end if;
end $precheck$;
do $snapshot$ declare r record;begin
 for r in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','kinnso_internal') and c.relkind in ('r','p') order by 1,2 loop
 execute format('insert into cleanup_before select %L,%L,coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from %I.%I t',r.nspname,r.relname,r.nspname,r.relname);
 end loop;
 insert into cleanup_before select 'auth','users',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from auth.users t;
end $snapshot$;
do $assert_before$ begin
 if (select count(*) from cleanup_before)<>(select count(*) from cleanup_expected) or exists(select 1 from cleanup_expected e full join cleanup_before s using(schema_name,table_name) where e.table_name is null or s.table_name is null or jsonb_array_length(s.rows)<>e.before_count or md5(s.rows::text)<>e.before_hash) then raise exception 'CLEANUP_ABORT: before snapshot drift; refresh the reviewed inventory';end if;
end $assert_before$;
delete from public.booking_requests where id=any((select ids from cleanup_roots where table_name='booking_requests')::uuid[]);
delete from public.missions where id=any((select ids from cleanup_roots where table_name='missions')::uuid[]);
delete from public.merchant_profiles where id=any((select ids from cleanup_roots where table_name='merchant_profiles')::uuid[]);
delete from public.articles where id=any((select ids from cleanup_roots where table_name='articles')::uuid[]);
do $snapshot$ declare r record;begin
 for r in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','kinnso_internal') and c.relkind in ('r','p') order by 1,2 loop
 execute format('insert into cleanup_after select %L,%L,coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from %I.%I t',r.nspname,r.relname,r.nspname,r.relname);
 end loop;
 insert into cleanup_after select 'auth','users',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from auth.users t;
end $snapshot$;
do $keep$ begin
 if exists(select 1 from cleanup_before b join cleanup_after a using(schema_name,table_name) where (b.table_name in ('guides','guide_versions','guide_drafts','guide_version_attestations','creators','users','kinnso_ops_members','ops_audit_log','launch_signoffs')) and b.rows is distinct from a.rows) then raise exception 'CLEANUP_ABORT: protected guide/identity/history table changed';end if;
end $keep$;
do $assert_after$ begin
 if (select count(*) from cleanup_after)<>(select count(*) from cleanup_expected) or exists(select 1 from cleanup_expected e full join cleanup_after s using(schema_name,table_name) where e.table_name is null or s.table_name is null or jsonb_array_length(s.rows)<>e.after_count or md5(s.rows::text)<>e.after_hash) then raise exception 'CLEANUP_ABORT: after snapshot drift; refresh the reviewed inventory';end if;
end $assert_after$;
select jsonb_build_object('result','LOCAL_NARROW_REHEARSAL_OK_ROLLBACK_FOLLOWS','schema',schema_name,'table',table_name,'before',before_count,'after',after_count,'removed',before_count-after_count) from cleanup_expected where before_hash<>after_hash order by schema_name,table_name;
rollback;
select 'ROLLBACK_COMPLETE_NO_PRODUCTION_CHANGE' as result;
