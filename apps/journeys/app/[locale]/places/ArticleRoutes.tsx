import type {Reading} from '../../../lib/editorial/archive';
import {publicStarters} from '../../../lib/editorial/starters';
import type {PublicLanguage} from '../../../lib/seo/public-language';
import {Icon} from './presentation';
import styles from './places.module.css';

const labels: Partial<Record<PublicLanguage, [heading: string, action: string, note: string]>> = {
  en: ['From article to itinerary', 'Start a private guide', 'Sign in as a creator to review both stops before adding them to an editable draft.'],
  'zh-HK': ['跟住文章排行程', '建立私人指南', '以創作者身分登入，確認兩個景點後即可加入草稿，再寫下自己的遊覽心得。'],
  'zh-tw': ['把文章變成行程', '建立私人指南', '以創作者身分登入後，在英文編輯器確認兩個景點，再加入草稿。景點名稱會保留繁體中文。'],
  ja: ['記事から旅のルートを組み立てる', '非公開ガイドを作成', 'Kinnso アカウントが必要です。編集画面は英語で開きます。スポット名とルートは日本語のまま引き継がれます。'],
};

export async function renderArticleRoutes({locale, articles, placeId}: {
  locale: PublicLanguage; articles: Reading[]; placeId?: string;
}) {
  const copy = labels[locale];
  if (!copy) return null;
  const plans = await publicStarters(locale, articles, placeId);
  if (!plans.length) return null;
  const [heading, action, note] = copy;
  return <section aria-labelledby="route-heading" className={styles.routes}>
    <h2 id="route-heading">{heading}</h2>
    <p id="route-note">{note}</p>
    <div className={styles.plans}>
      {plans.map(plan => <article key={plan.key} id={plan.key} className={styles.plan}>
        <h3>{plan.route}</h3>
        <a className={styles.articleSource} href={plan.article.url} rel="external noreferrer">
          <bdi>{plan.article.title}</bdi><Icon name="external"/>
        </a>
        <ol>
          {plan.stops.map(stop => <li key={stop.id}><a href={stop.url}>{stop.title}</a></li>)}
        </ol>
        <a className={styles.primary} href={plan.href} aria-describedby="route-note" aria-label={action + ' · ' + plan.route}>
          <Icon name="book"/>{action}
        </a>
      </article>)}
    </div>
  </section>;
}
