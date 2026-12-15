import {readFileSync} from 'node:fs';
import {migrationUrl} from '../packaged-source.mjs';

// Install only missing migration groups, always in the caller's rollback transaction.
const migration = name => readFileSync(migrationUrl(name+'.sql',new URL('../',import.meta.url)),'utf8');
export const journeySchema = String.raw`
select to_regclass('public.kinnso_trip_destination_approvals') is null as approvals \gset
\if :approvals
${migration('20261214145000_kinnso_trip_import_provenance')}
\endif
select to_regclass('kinnso_internal.journey_flow_events') is null as ledger \gset
\if :ledger
${migration('20261214150000_kinnso_journey_flow')}
\endif
select to_regprocedure('public.trip_match_visible(public.guides)') is null as matching \gset
\if :matching
${migration('20261214151000_kinnso_trip_guide_match_fields')}
${migration('20261214152000_kinnso_trip_guide_discovery_visibility')}
\endif
select to_regprocedure('public.get_kinnso_journey_flow_report(integer,date)') is null as reporting \gset
\if :reporting
${migration('20261215100000_kinnso_journey_flow_report')}
${migration('20261215101000_kinnso_journey_flow_content_rank')}
\endif
select to_regclass('kinnso_internal.journey_daily_counts') is null as finalization \gset
\if :finalization
${migration('20261215120000_kinnso_journey_finalization')}
\endif
select to_regprocedure('public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid,text,text,text)') is null as privacy \gset
\if :privacy
${migration('20261215122000_kinnso_journey_measurement_privacy')}
\endif
`;
