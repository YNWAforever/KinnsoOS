import {Suspense} from 'react';
import type {ArticleBlock, PublicArticle} from '../../../lib/seo/public-article';
import {articleCanonical, articlePhoto, articleStructuredData} from '../../../lib/seo/article-presentation';
import {articleLabels} from '../../../lib/seo/article-labels';
import type {ArticleCategory} from '../../../lib/seo/article-listing';
import {articleQuestions, contentLanguage, type PublicLanguage} from '../../../lib/seo/public-language';
import {discoveryCopy} from '../places/discovery-copy';
import {Icon} from '../places/presentation';
import {ArticleSuggestions} from './ArticleSuggestions';
import styles from './native-article.module.css';

const contents: Record<PublicLanguage, string> = {
  en: 'In this article', 'zh-HK': '文章目錄', 'zh-tw': '文章目錄', 'zh-cn': '文章目录',
  ja: '目次', ko: '목차', th: 'สารบัญ',
};

const translationCredit:Record<PublicLanguage,string> = {
  en:'Translation adapted by Kinnso Journeys', 'zh-HK':'Kinnso Journeys 翻譯整理',
  'zh-tw':'Kinnso Journeys 翻譯整理', 'zh-cn':'Kinnso Journeys 翻译整理',
  ja:'翻訳・編集 Kinnso Journeys', ko:'번역 및 편집 Kinnso Journeys', th:'แปลและเรียบเรียงโดย Kinnso Journeys',
};

function Horizon() {
  return <svg aria-hidden="true" className={styles.horizon} viewBox="0 0 360 230" fill="none">
    <circle cx="239" cy="140" r="78" fill="var(--picks-orange)"/>
    <path d="M0 230Q73 166 148 175T360 114V230Z" fill="#ffd0a5"/>
    <path d="M78 230Q171 216 240 176T360 157V230Z" fill="#ffb26b"/>
    <path d="M196 230Q271 180 360 199V230Z" fill="#ec762b"/>
    <path d="M36 144C114 146 159 60 112 78S132 142 245 36" stroke="#994317" strokeDasharray="4 6" strokeLinecap="round" strokeWidth="2"/>
    <path d="m245 31 42-18-19 42-6-17-17-7Z" fill="#80330a"/>
    <path d="m262 38 25-25" stroke="#fff0e3" strokeWidth="2"/>
  </svg>;
}

// Only the reader's sanitized block HTML is markup. Titles, credits and captions stay text.
function Block({block, index, number}: {block: ArticleBlock; index: number; number?: number}) {
  return <section id={'article-block-' + index} className={styles.block} data-kind={block.type}>
    {block.title && <h2>{number && <span aria-hidden="true">{number}</span>}{block.title}</h2>}
    {block.subtitle && <p className={styles.subtitle}>{block.subtitle}</p>}
    {block.image && <img src={block.image} alt={block.title} loading="lazy"/>}
    {block.html && <div className={styles.prose} dangerouslySetInnerHTML={{__html: block.html}}/>}
    {block.fields.length > 0 && <ul className={styles.fields}>
      {block.fields.map(({label, href}, i) => <li key={i}>
        {href ? <a href={href} rel="noopener noreferrer nofollow">{label}</a> : label}
      </li>)}
    </ul>}
    {block.images.length > 0 && <div className={styles.gallery}>
      {block.images.map(({url, description}, i) => <figure key={i}>
        <img src={url} alt={description} loading="lazy"/>
        {description && <figcaption>{description}</figcaption>}
      </figure>)}
    </div>}
  </section>;
}

export function NativeArticle({article, locale}: {article: PublicArticle; locale: PublicLanguage}) {
  const copy = discoveryCopy[locale];
  const source = articleCanonical(article);
  const photo = articlePhoto(article);
  const library = '/' + locale + '/readings';
  // Archive calendar dates are based on Hong Kong publication time.
  const date = new Intl.DateTimeFormat(locale, {dateStyle: 'long', timeZone: 'Asia/Hong_Kong'});
  const headings = article.blocks.map(({title}, index) => ({title, index})).filter(item => item.title);
  let number = 0;

  return <main lang={contentLanguage(locale)} className={styles.reader}>
    <nav className={styles.links} aria-label={articleLabels[locale].title}>
      <a href={library}><Icon name="back"/>{copy.archive}</a>
      {article.originalUrl && <a href={source} rel="external noreferrer">{copy.source}<Icon name="external"/></a>}
    </nav>
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html: articleStructuredData(article)}}/>
    <article lang={contentLanguage(article.locale)}>
      <header className={styles.hero}>
        <div className={styles.heading}>
          <div className={styles.kicker}>
            <span lang="en">Kinnso Picks</span>{articleLabels[locale].categories[article.category as ArticleCategory]}
          </div>
          <h1>{article.title}</h1>
          <div className={styles.byline}>
            {article.author && <bdi>{article.author}</bdi>}
            {article.journeysTranslation && <span>{translationCredit[locale]}</span>}
            <time dateTime={article.publishedAt}>{date.format(new Date(article.publishedAt))}</time>
          </div>
        </div>
        {photo ? <img className={styles.cover} src={photo.path} alt={photo.alt} width={photo.width} height={photo.height} fetchPriority="high" aria-describedby="article-photo-credit"/>
        : article.coverImage ? <img className={styles.cover} src={article.coverImage} alt={article.title} fetchPriority="high"/> : <Horizon/>}
      </header>
      {photo && <p id="article-photo-credit" className={styles.photoCredit}>
        {photo.alt} · {article.editorialPhoto ? <>
          <bdi>{photo.creator}</bdi> · {photo.source.startsWith('https://')
            ? <a href={photo.source} rel="external nofollow noreferrer">{photo.source}</a> : <bdi>{photo.source}</bdi>}
          {' · '}<bdi>{photo.license}</bdi>
        </> : <>
          <a href={photo.source} rel="external noreferrer"><bdi>{photo.creator}</bdi> / Wikimedia Commons</a>
          {' · '}<a href={photo.licenseUrl} rel="license noreferrer">{photo.license}</a>
        </>}
      </p>}
      <div className={styles.column}>
        {headings.length >= 4 && <details className={styles.contents}>
          <summary>{contents[locale]}</summary>
          <ol>{headings.map(({title, index}) => <li key={index}>
            <a href={'#article-block-' + index}>{title}</a>
          </li>)}</ol>
        </details>}
        {article.blocks.length === 0 && article.summary && <p>{article.summary}</p>}
        {article.blocks.map((block, index) => <Block key={index} block={block} index={index}
          number={block.type === 'number-box' && block.title ? ++number : undefined}/>)}
        {article.faqs.length > 0 && <section className={styles.faq}>
          <h2>{articleQuestions[locale]}</h2>
          {article.faqs.map(({question, answer}, index) => <details key={index}>
            <summary>{question}</summary><p>{answer}</p>
          </details>)}
        </section>}
      </div>
    </article>
    <Suspense fallback={null}>
      <ArticleSuggestions locale={locale} source={source}/>
    </Suspense>
    <div className={styles.more}><a href={library}>{copy.all}<Icon name="next"/></a></div>
  </main>;
}
