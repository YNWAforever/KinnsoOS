import type {PublicLanguage} from '../../lib/seo/public-language';

const notice: Record<PublicLanguage,string> = {
  en: 'The ramen article has been archived. Explore current travel guides below.',
  'zh-HK': '這篇拉麵文章已下架。你可以在下方探索最新旅遊攻略。',
  'zh-tw': '這篇拉麵文章已下架。請在下方瀏覽最新旅遊指南。',
  'zh-cn': '这篇拉面文章已下架。请在下方浏览最新旅行攻略。',
  ja: 'ラーメンの記事は公開を終了しました。下の最新の旅行ガイドをご覧ください。',
  ko: '라멘 기사 게시가 종료되었습니다. 아래에서 최신 여행 가이드를 살펴보세요.',
  th: 'บทความราเมนนี้ยุติการเผยแพร่แล้ว ดูคู่มือท่องเที่ยวล่าสุดได้ด้านล่าง',
};

export function ArchivedArticleNotice({locale}: {locale: PublicLanguage}) {
  return <p className="k-card" role="status">{notice[locale]}</p>;
}
