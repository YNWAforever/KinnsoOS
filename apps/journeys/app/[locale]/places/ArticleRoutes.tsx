import type {Reading} from '../../../lib/editorial/archive';
import {publicStarters} from '../../../lib/editorial/starters';
import type {PublicLanguage} from '../../../lib/seo/public-language';
import {starterTripHref} from '../../../lib/studio/starter-trip';
import {Icon} from './presentation';
import styles from './places.module.css';

type RouteLabels = {
  heading: string;
  tripAction: string;
  tripNote: string;
  creatorAction: string;
  creatorNote: string;
};

const labels: Partial<Record<PublicLanguage, RouteLabels>> = {
  en: {
    heading: 'From article to itinerary',
    tripAction: 'Plan my trip',
    tripNote: 'Opening this page saves nothing. You can review and edit the itinerary before saving it on this device.',
    creatorAction: 'Start a private guide',
    creatorNote: 'Sign in as a creator to review both stops before adding them to an editable draft.',
  },
  'zh-HK': {
    heading: '跟住文章排行程',
    tripAction: '規劃我的行程',
    tripNote: '開啟此頁不會保存。你可以先核對及修改行程，再保存至此裝置。',
    creatorAction: '建立私人指南',
    creatorNote: '以創作者身分登入，確認兩個景點後即可加入草稿，再寫下自己的遊覽心得。',
  },
  'zh-tw': {
    heading: '把文章變成行程',
    tripAction: '規劃我的行程',
    tripNote: '開啟此頁不會儲存。你可以先核對及修改行程，再儲存至此裝置。',
    creatorAction: '建立私人指南',
    creatorNote: '以創作者身分登入後，在英文編輯器確認兩個景點，再加入草稿。景點名稱會保留繁體中文。',
  },
  ja: {
    heading: '記事から旅のルートを組み立てる',
    tripAction: '旅のプランを作る',
    tripNote: 'このページを開いても保存されません。確認して編集してから、この端末に保存できます。',
    creatorAction: '非公開ガイドを作成',
    creatorNote: 'Kinnso アカウントが必要です。編集画面は英語で開きます。スポット名とルートは日本語のまま引き継がれます。',
  },
};

export async function renderArticleRoutes({locale, articles, placeId}: {
  locale: PublicLanguage; articles: Reading[]; placeId?: string;
}) {
  const copy = labels[locale];
  if (!copy) return null;
  const plans = await publicStarters(locale, articles, placeId);
  if (!plans.length) return null;
  const {heading, tripAction, tripNote, creatorAction, creatorNote} = copy;
  return <section aria-labelledby="route-heading" className={styles.routes}>
    <h2 id="route-heading">{heading}</h2>
    <p id="route-trip-note">{tripNote}</p>
    <div className={styles.plans}>
      {plans.map(plan => <article key={plan.key} id={plan.key} className={styles.plan}>
        <h3>{plan.route}</h3>
        <a className={styles.articleSource} href={plan.article.url} rel="external noreferrer">
          <bdi>{plan.article.title}</bdi><Icon name="external"/>
        </a>
        <ol>
          {plan.stops.map(stop => <li key={stop.id}><a href={stop.url}>{stop.title}</a></li>)}
        </ol>
        <a className={styles.primary} data-starter-action="plan" href={starterTripHref(plan.key, locale)}
          aria-describedby="route-trip-note" aria-label={tripAction + ' · ' + plan.route}>
          {tripAction}
        </a>
        <a className={styles.creatorAction} data-starter-action="creator" href={plan.href}
          aria-describedby="route-creator-note" aria-label={creatorAction + ' · ' + plan.route}>
          <Icon name="book"/>{creatorAction}
        </a>
      </article>)}
    </div>
    <p id="route-creator-note" className={styles.creatorNote}>{creatorNote}</p>
  </section>;
}
