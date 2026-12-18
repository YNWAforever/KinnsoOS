CREATE OR REPLACE FUNCTION public.record_discovery_metrics(p_events jsonb) returns integer
language plpgsql security definer set search_path = pg_catalog as $$
declare
  today constant date := (statement_timestamp() at time zone 'Asia/Hong_Kong')::date;
  fields constant text[] := array['event','source','surface','locale','outcome','content'];
  item jsonb;
  search_event jsonb;
  name_ text; provider text; page text; lang text; result text; key_ text collate "C";
  engine boolean;
  crawler boolean;
  seen text[] := '{}';
begin
  perform from kinnso_internal.runtime_flags where flag='discovery_metrics' and enabled for share;
  if not found then return 0; end if;
  if jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'invalid_discovery_batch' using errcode='22023';
  end if;
  if jsonb_array_length(p_events) not between 1 and 11 then
    raise exception 'invalid_discovery_batch' using errcode='22023';
  end if;

  -- The server resolves published keys. Only bounded, typed dimensions may cross this boundary.
  for item in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(item)<>'object' then
      raise exception 'invalid_discovery_event' using errcode='22023';
    end if;
    if not (item ?& fields) or item-fields <> '{}'::jsonb
      or exists(select from jsonb_each(item) where jsonb_typeof(value)<>'string') then
      raise exception 'invalid_discovery_fields' using errcode='22023';
    end if;
    name_ := item->>'event';
    provider := item->>'source';
    page := item->>'surface';
    lang := item->>'locale';
    result := item->>'outcome';
    key_ := item->>'content';
    engine := provider in ('google','bing','yahoo','baidu','duckduckgo','yandex','naver');
    crawler := name_ in ('ai_crawl','ai_retrieval','search_crawl');
    if (not engine and provider not in ('chatgpt','perplexity','claude','gemini','copilot','grok',
        'deepseek','meta','openai','anthropic','other_ai','unknown'))
      or (engine and name_ in ('mcp_init','mcp_list','mcp_search','api_search','mcp_result','api_result'))
      or (crawler and engine<>(name_='search_crawl'))
      or lang not in ('en','zh-HK','zh-tw','zh-cn','ja','ko','th','none')
      or result not in ('ok','empty','partial','unavailable','invalid')
      or (result<>'ok' and name_ not in ('mcp_search','api_search'))
      or octet_length(key_)>129 then
      raise exception 'invalid_discovery_dimensions' using errcode='22023';
    end if;

    case
      when name_ in ('mcp_init','mcp_list') then
        if page<>'catalog' or lang<>'none' or key_<>'' then
          raise exception 'invalid_discovery_catalog' using errcode='22023';
        end if;
      when name_ in ('mcp_search','api_search') then
        if search_event is not null or page not in ('places','articles','guides','starters') or lang='none' or key_<>'' then
          raise exception 'invalid_discovery_search' using errcode='22023';
        end if;
        search_event := item;
      when name_ in ('mcp_result','api_result') then
        if lang='none' or key_=any(seen) or not (
          (page='places' and key_ ~ '^q[1-9][0-9]{0,10}$') or
          (page='articles' and key_ ~ '^(destinations|dining|shopping)/[A-Za-z0-9][A-Za-z0-9_-]{0,115}$')
        ) then raise exception 'invalid_discovery_result' using errcode='22023'; end if;
        seen := array_append(seen,key_);
      when name_ in ('landing','open_article','start_guide','plan_studio','booking_entry',
                     'ai_crawl','ai_retrieval','search_crawl') then
        if provider='unknown'
          or (name_='booking_entry' and page<>'guide')
          or (not crawler and page='connect' and lang not in ('en','zh-HK'))
          or page not in ('home','places','city','place','readings','guide','explore','connect','robots','sitemap')
          or (page in ('robots','sitemap') and (lang<>'none' or not crawler))
          or (page not in ('robots','sitemap') and lang='none')
          or (key_<>'' and (page not in ('city','place') or key_ !~ '^q[1-9][0-9]{0,10}$')) then
          raise exception 'invalid_discovery_page' using errcode='22023';
        end if;
      else raise exception 'invalid_discovery_event' using errcode='22023';
    end case;
  end loop;

  -- Exactly one matching search and up to ten unique exposures, independent of order.
  if search_event is not null or cardinality(seen)>0 then
    if search_event is null or jsonb_array_length(p_events)<>1+cardinality(seen)
      or (cardinality(seen)>0 and search_event->>'outcome' not in ('ok','partial'))
      or exists (
        select from jsonb_array_elements(p_events) e where e<>search_event and
          (e->>'event' <> replace(search_event->>'event','_search','_result')
           or e->>'source' <> search_event->>'source' or e->>'locale' <> search_event->>'locale'
           or e->>'surface' <> search_event->>'surface')
      ) then raise exception 'invalid_discovery_batch' using errcode='22023'; end if;
  end if;

  -- Fallback if an operator enabled the runtime flag directly.
  insert into kinnso_internal.discovery_activation(started) values (today)
    on conflict (singleton) do nothing;

  -- Group equal inputs once and acquire locks in key order for concurrent batches.
  insert into kinnso_internal.discovery_daily as d(day,event,source,surface,locale,outcome,content,hits)
    select today,event,source,surface,locale,outcome,content,count(*)
    from jsonb_to_recordset(p_events) as x(event text,source text,surface text,locale text,outcome text,content text)
    group by event,source,surface,locale,outcome,content
    order by event,source,surface,locale,outcome,content
    on conflict (day,event,source,surface,locale,outcome,content)
    do update set hits=d.hits+excluded.hits;

  -- The day-leading key bounds the scan. Reports enforce retention even when idle.
  delete from kinnso_internal.discovery_daily where ctid in (
    select ctid from kinnso_internal.discovery_daily where day<today-89
    order by day limit 100 for update skip locked
  );
  return jsonb_array_length(p_events);
end $$;
