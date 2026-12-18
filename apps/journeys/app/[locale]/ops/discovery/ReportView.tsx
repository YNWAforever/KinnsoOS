import {useMemo, useState, type ReactNode} from 'react';
import type {DiscoveryReport, Source} from '../../../../lib/discovery-metrics/contracts';
import {isEngine, resultPath, summarize, type Language} from '../../../../lib/discovery-metrics/report';
import styles from './discovery.module.css';

type Summary = ReturnType<typeof summarize>;
type Translate = (en: string, zh: string) => string;
type Metric = keyof Summary['totals'];
export type TableRow = [string, ...number[]] | {key: string; cells: ReactNode[]};
const number = new Intl.NumberFormat('en').format;
const metrics: Metric[] = ['landings', 'actions', 'bots', 'searches'];
const brands = {
  google: 'Google', bing: 'Bing', yahoo: 'Yahoo', baidu: 'Baidu', duckduckgo: 'DuckDuckGo', yandex: 'Yandex',
  naver: 'Naver', chatgpt: 'ChatGPT', perplexity: 'Perplexity', claude: 'Claude', gemini: 'Gemini',
  copilot: 'Copilot', grok: 'Grok', deepseek: 'DeepSeek', meta: 'Meta', openai: 'OpenAI', anthropic: 'Anthropic',
};

export function sourceLabel(source: Source, t: Translate) {
  return source === 'unknown' ? t('Unknown', '未知') : source === 'other_ai' ? t('Other AI', '其他 AI') : brands[source];
}

export function Breakdown({title, labels, rows, empty, note, heading: Heading = 'h2'}: {
  title: string; labels: string[]; rows: TableRow[]; empty: string; note?: ReactNode; heading?: 'h2' | 'h3';
}) {
  return <section className={styles.card}>
    <Heading>{title}</Heading>
    {note}
    {rows.length === 0 ? <p>{empty}</p> :
      <table className={styles.table} role="table" aria-label={title}>
        <thead role="rowgroup"><tr role="row">{labels.map(label => <th role="columnheader" scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody role="rowgroup">{rows.map(row => {
          const key = Array.isArray(row) ? row[0] : row.key;
          const [name, ...values] = Array.isArray(row) ? row : row.cells;
          return <tr role="row" key={key}>
            <th role="rowheader" scope="row">{name}</th>
            {values.map((value, i) => <td role="cell" key={labels[i+1]}>
              <span aria-hidden="true">{labels[i+1]}</span>{typeof value === 'number' ? number(value) : value}
            </td>)}
          </tr>;
        })}</tbody>
      </table>}
  </section>;
}

function Trend({data, labels, t}: {data: Summary; labels: Record<Metric, string>; t: Translate}) {
  const {totals, daily} = data;
  const [selected, select] = useState<Metric>(() => metrics.find(key => totals[key]) ?? 'landings');
  const [day, choose] = useState('');
  const current = daily.find(d => d.day === day) ?? daily[daily.length - 1];
  const peak = Math.max(...daily.map(d => d[selected]));
  return <section className={styles.card}>
    <div className={styles.toolbar}>
      <h2>{t('Daily activity', '每日活動')}</h2>
      <p>{t('Today is still in progress.', '今天的數據仍在累計。')}</p>
    </div>
    <div className={styles.metrics} role="group" aria-label={t('Trend metric', '趨勢指標')}>
      {metrics.map(key => <button key={key} aria-pressed={key === selected} onClick={() => select(key)}>
        {labels[key]}<strong>{number(totals[key])}</strong>
      </button>)}
    </div>
    {!peak ? <p>{t('No events recorded for this metric.', '此指標尚未錄得活動。')}</p> : <>
      <div className={styles.toolbar}>
        <strong>{current.day} · {labels[selected]} {number(current[selected])}</strong>
        <p>{t('Peak', '最高')} {number(peak)}</p>
      </div>
      <div className={styles.chart}>
        <div aria-hidden="true" className={styles.bars}>
          {daily.map(d => <i key={d.day} data-active={d === current}
            style={{height: d[selected] ? 'max(2px, ' + (100 * d[selected] / peak) + '%)' : 0}}/>)}
        </div>
        <input type="range" min={0} max={daily.length - 1} value={daily.indexOf(current)}
          aria-label={labels[selected]} aria-valuetext={current.day + ', ' + number(current[selected])}
          onChange={e => choose(daily[e.currentTarget.valueAsNumber].day)}/>
      </div>
      <div className={styles.axis}><span>{daily[0].day}</span><span>{daily[daily.length - 1].day}</span></div>
    </>}
  </section>;
}

const crawlers = ['search_crawl', 'ai_crawl', 'ai_retrieval'] as const;
type Ranking = typeof crawlers[number] | 'mcp_result' | 'api_result';

function RankedLinks({top, event, t}: {
  top: DiscoveryReport['top']; event: Ranking; t: Translate;
}) {
  const headings = {
    search_crawl: t('Search crawl', '搜尋器爬取'), ai_crawl: t('AI crawl', 'AI 爬取'),
    ai_retrieval: t('AI retrieval', 'AI 擷取'), mcp_result: t('Agents · MCP', '代理程式 · MCP'), api_result: 'API',
  };
  const returned = event === 'mcp_result' || event === 'api_result';
  const items = top.filter(item => item.event === event).sort((a, b) => b.count - a.count);
  return <section className={styles.card}>
    <h3>{headings[event]}</h3>
    {items.length ? <ol className={styles.links}>
      {items.map(item => {
        const href = resultPath(item);
        if (!href) return null;
        const kind = item.surface === 'articles' ? t('Article', '文章')
          : item.surface === 'city' ? t('City', '城市') : t('Place', '景點');
        return <li key={href}>
          <a href={href} target="_blank" rel="noopener noreferrer">
            <span>{kind} · {item.locale}{item.label && ' · ' + item.content}</span>
            <bdi lang={item.locale}>{item.label ?? item.content}</bdi> ↗
          </a>
          <strong>{number(item.count)}</strong>
        </li>;
      })}
    </ol> : <p>{returned ? t('No eligible public links returned.', '未有傳回合資格的公開連結。')
      : t('No city or place requests recorded.', '未錄得城市或景點頁請求。')}</p>}
  </section>;
}

export function ReportView({report, locale}: {report: DiscoveryReport; locale: Language}) {
  const t: Translate = (en, zh) => locale === 'en' ? en : zh;
  const data = useMemo(() => summarize(report), [report]);
  const {started, from, to} = report;
  const range = <div className={styles.toolbar}>
    <strong>{from} – {to} · {t('Singapore / Hong Kong', '新加坡／香港')} (UTC+8)</strong>
    {started && <p>{t('Recording began', '開始記錄日期')} {started}</p>}
  </div>;
  if (!started || !report.rows.length) return <>{range}<section className={styles.card} role="status">
    <h2>{!started ? t('Awaiting activation', '尚未啟用') : t('No events recorded in this window', '此時段未錄得活動')}</h2>
    <p>{!started ? t('Daily counts will appear once recording begins.', '啟用後才會顯示每日統計。')
      : t('Only eligible requests and consented browser activity appear here.', '只顯示符合條件的請求及已獲同意的瀏覽器活動。')}</p>
  </section></>;

  const names = {
    landings: t('Referral landings', '引薦到訪'), actions: t('Landing clicks', '到訪頁點擊'),
    bots: t('Claimed bot requests', '自稱爬蟲的請求'), searches: t('Catalog searches', '目錄搜尋'),
  };
  const brand = (source: Source) => sourceLabel(source,t);
  const providers = Array.from(data.providers);
  const referrals = (search: boolean): TableRow[] => providers
    .filter(([source, values]) => values.landing && isEngine(source) === search && source !== 'unknown')
    .sort((a, b) => b[1].landing - a[1].landing)
    .map(([source, values]) => [brand(source), values.landing]);
  const noReferrals = t('No consented referrals recorded.', '未錄得已獲同意的引薦到訪。');
  const labels = [t('Provider', '來源'), t('Landings', '到訪次數')];
  const resultLabels = [t('Searches', '搜尋'), t('OK', '成功'), t('Empty', '無結果'),
    t('Partial', '部分結果'), t('Unavailable', '無法使用'), t('Invalid', '無效')];
  const outcomes = (name: string, counts: Summary['mcp']): TableRow => [
    name, counts.total, counts.ok, counts.empty, counts.partial, counts.unavailable, counts.invalid,
  ];
  const toolNames = {articles: t('Articles', '文章'), places: t('Places', '景點'), guides: t('Guides', '攻略'),
    starters: t('Starter routes', '起步路線')};
  const noSearches = t('No catalog searches recorded.', '未錄得目錄搜尋。');
  const {actions, mcp, api} = data;
  return <>
    {range}
    <Trend data={data} labels={names} t={t}/>
    <div className={styles.section}>
      <h2>{t('Browser referrals', '瀏覽器引薦')}</h2>
      <p>{t('Counts include every consented landing and click on that page. One visitor can contribute several events.',
        '只計已同意記錄的引薦到訪及該頁點擊。同一訪客可產生多次活動。')}</p>
    </div>
    <div className={styles.columns}>
      <Breakdown title={t('Search engines', '搜尋器') + ' · ' + number(data.searchReferrals)}
        labels={labels} rows={referrals(true)} empty={noReferrals}/>
      <Breakdown title={t('AI referrals', 'AI 引薦') + ' · ' + number(data.aiReferrals)}
        labels={labels} rows={referrals(false)} empty={noReferrals}/>
    </div>
    <Breakdown title={t('Landing page actions', '到訪頁操作')} labels={[t('Action', '操作'), t('Clicks', '點擊次數')]}
      rows={data.totals.actions ? [
        [t('Open article', '開啟文章'), actions.open_article], [t('Start guide', '開始攻略'), actions.start_guide],
        [t('Plan in Studio', '在工作室規劃'), actions.plan_studio], [t('Open booking', '進入預訂頁'), actions.booking_entry],
      ] : []} empty={t('No consented landing clicks recorded.', '未錄得已獲同意的到訪頁點擊。')}/>
    <div className={styles.section}>
      <h2>{t('Automated requests', '自動化請求')}</h2>
      <p>{t('Clients identify themselves. Their identity and any AI citations are unverified.',
        '分類依據是用戶端自行申報的身分，無法確認真實身分或 AI 引用。')}</p>
    </div>
    <Breakdown title={names.bots} labels={[labels[0], t('Search crawl', '搜尋器爬取'), t('AI crawl', 'AI 爬取'), t('AI retrieval', 'AI 擷取')]}
      rows={providers.filter(([, p]) => p.search_crawl || p.ai_crawl || p.ai_retrieval)
        .map(([source, p]) => [brand(source), p.search_crawl, p.ai_crawl, p.ai_retrieval])}
      empty={t('No claimed bot requests recorded.', '未錄得自稱爬蟲的請求。')}/>
    <div className={styles.section}>
      <h2>{t('Most requested city and place pages', '最多請求的城市及景點頁')}</h2>
      <p>{t('Up to 30 pages per request type. Each language is counted separately.',
        '每類請求最多顯示 30 個頁面，各語言版本分開計算。')}</p>
    </div>
    <div className={styles.rankings}>
      {crawlers.map(event => <RankedLinks key={event} event={event} t={t} top={report.top}/>)}
    </div>
    <div className={styles.section}>
      <h2>{t('Catalog usage', '目錄使用情況')}</h2>
      <p>{t('MCP initializations', 'MCP 初始化')} {number(data.init)} · {t('Tool lists', '列出工具')} {number(data.list)}</p>
    </div>
    <Breakdown title={t('Search outcomes', '搜尋結果')} labels={[t('Channel', '渠道'), ...resultLabels]}
      rows={data.totals.searches ? [outcomes(t('Agents · MCP', '代理程式 · MCP'), mcp), outcomes('API', api)] : []}
      empty={noSearches}/>
    <Breakdown title={t('Searches by claimed provider', '按自報來源劃分的搜尋')}
      labels={[labels[0], t('Agents · MCP', '代理程式 · MCP'), 'API']}
      rows={providers.filter(([, p]) => p.mcp_search || p.api_search)
        .map(([source, p]) => [brand(source), p.mcp_search, p.api_search])} empty={noSearches}/>
    <Breakdown title={t('Searches by tool', '按工具劃分的搜尋')} labels={[t('Tool', '工具'), ...resultLabels]}
      rows={Array.from(data.tools, ([tool, counts]) => outcomes(toolNames[tool as keyof typeof toolNames], counts))}
      empty={noSearches}/>
    <Breakdown title={t('Activity by locale', '按語言地區劃分的活動')}
      labels={[t('Locale', '語言地區'), ...metrics.map(k => names[k])]}
      rows={Array.from(data.locales, ([key, counts]) => [key === 'none' ? t('Unspecified', '未指定') : key, ...metrics.map(k => counts[k])])}
      empty={t('No locale activity recorded.', '未錄得語言地區活動。')}/>
    <div className={styles.section}>
      <h2>{t('Most returned public links', '最常傳回的公開連結')}</h2>
      <p>{t('Up to 30 links per channel, grouped by language. Counts reflect appearances, even without a click.',
        '每個渠道最多顯示 30 條連結，各語言版本分開計算。每次傳回均會計算，毋須點擊。')}</p>
    </div>
    <div className={styles.columns}>
      <RankedLinks t={t} top={report.top} event="mcp_result"/>
      <RankedLinks t={t} top={report.top} event="api_result"/>
    </div>
  </>;
}
