import type { GuideHonestyStatus, GuideRightsBasis } from '../content-honesty/contracts';
import type { PublicLanguage } from './public-language.ts';

type HonestyLabels = {
  heading: string;
  status: Record<GuideHonestyStatus, string>;
  rightsBasis: Record<GuideRightsBasis, string>;
  note: Record<Exclude<GuideHonestyStatus, 'verified'>, string>;
  sources: (count: number) => string;
  missingSources: string;
  verifiedPlace: (date: string) => string;
  missingDate: string;
};

export const honestyLabels: Record<PublicLanguage, HonestyLabels> = {
  en: {
    heading: 'Content status',
    status: {
      synthetic: 'Sample content',
      unverified: 'Unverified author-published',
      attested: 'Author-attested',
      verified: 'Verified',
    },
    rightsBasis: {
      original: 'Original work',
      licensed: 'Licensed content',
      unknown: 'Rights basis not provided',
    },
    note: {
      synthetic: 'Sample content, not real editorial content.',
      unverified: 'No author attestation, no source references, place details unverified.',
      attested: 'Author attestation only; sources and place details are still unverified.',
    },
    sources: (count) => `${count} ${count === 1 ? 'source' : 'sources'}`,
    missingSources: 'Sources not provided',
    verifiedPlace: (date) => `place details verified ${date}`,
    missingDate: 'place verification date not provided',
  },
  'zh-HK': {
    heading: '內容狀態',
    status: {
      synthetic: '示範內容',
      unverified: '作者發布・未核實',
      attested: '作者已聲明',
      verified: '已核實',
    },
    rightsBasis: {
      original: '原創作品',
      licensed: '授權內容',
      unknown: '未提供授權依據',
    },
    note: {
      synthetic: '示範內容，並非真實編輯內容。',
      unverified: '未有作者聲明、未有來源引用，地點資料未核實。',
      attested: '僅作者聲明；來源及地點資料仍未核實。',
    },
    sources: (count) => `${count} 個來源`,
    missingSources: '來源數未提供',
    verifiedPlace: (date) => `地點資料已於 ${date} 核實`,
    missingDate: '地點核實日期未提供',
  },
  'zh-tw': {
    heading: '內容狀態',
    status: {
      synthetic: '示範內容',
      unverified: '作者發布・尚未查證',
      attested: '作者已聲明',
      verified: '已查證',
    },
    rightsBasis: {
      original: '原創作品',
      licensed: '經授權內容',
      unknown: '未提供權利依據',
    },
    note: {
      synthetic: '這是示範內容，並非實際的編輯內容。',
      unverified: '尚無作者聲明，也未列出來源，地點資訊尚未查證。',
      attested: '僅有作者聲明，來源和地點資訊仍未查證。',
    },
    sources: (count) => `${count} 個來源`,
    missingSources: '未提供來源數量',
    verifiedPlace: (date) => `地點資訊已於 ${date} 查證`,
    missingDate: '未提供地點查證日期',
  },
  'zh-cn': {
    heading: '内容状态',
    status: {
      synthetic: '示例内容',
      unverified: '作者发布 · 未核实',
      attested: '作者已声明',
      verified: '已核实',
    },
    rightsBasis: {
      original: '原创作品',
      licensed: '已获授权的内容',
      unknown: '未提供权利依据',
    },
    note: {
      synthetic: '这是示例内容，并非实际的编辑内容。',
      unverified: '没有作者声明，也未列出参考来源，地点信息尚未核实。',
      attested: '仅有作者声明，来源和地点信息仍未核实。',
    },
    sources: (count) => `${count} 个来源`,
    missingSources: '未提供来源数量',
    verifiedPlace: (date) => `地点信息已于 ${date} 核实`,
    missingDate: '未提供地点核实日期',
  },
  ja: {
    heading: 'コンテンツの確認状況',
    status: {
      synthetic: 'サンプル',
      unverified: '作者が公開・未確認',
      attested: '作者による申告あり',
      verified: '確認済み',
    },
    rightsBasis: {
      original: 'オリジナル作品',
      licensed: '許諾を受けたコンテンツ',
      unknown: '権利の根拠は未記載',
    },
    note: {
      synthetic: 'これはサンプルで、実際の編集記事ではありません。',
      unverified: '作者の申告や出典の記載はありません。場所の情報は未確認です。',
      attested: '作者の申告のみです。出典と場所の情報はまだ確認されていません。',
    },
    sources: (count) => `出典${count}件`,
    missingSources: '出典数は未記載',
    verifiedPlace: (date) => `場所の情報の確認日：${date}`,
    missingDate: '場所の確認日は未記載',
  },
  ko: {
    heading: '콘텐츠 확인 상태',
    status: {
      synthetic: '예시 콘텐츠',
      unverified: '작성자가 게시함 · 미확인',
      attested: '작성자 확인 진술 있음',
      verified: '확인됨',
    },
    rightsBasis: {
      original: '창작물',
      licensed: '이용 허락을 받은 콘텐츠',
      unknown: '권리 근거가 제공되지 않음',
    },
    note: {
      synthetic: '실제 편집 콘텐츠가 아닌 예시입니다.',
      unverified: '작성자의 확인 진술과 출처 표기가 없으며, 장소 정보는 아직 확인되지 않았습니다.',
      attested: '작성자의 확인 진술만 있습니다. 출처와 장소 정보는 아직 확인되지 않았습니다.',
    },
    sources: (count) => `출처 ${count}개`,
    missingSources: '출처 수 미제공',
    verifiedPlace: (date) => `장소 정보 확인일 ${date}`,
    missingDate: '장소 확인 날짜 미제공',
  },
  th: {
    heading: 'สถานะเนื้อหา',
    status: {
      synthetic: 'เนื้อหาตัวอย่าง',
      unverified: 'เผยแพร่โดยผู้เขียน · ยังไม่ผ่านการตรวจสอบ',
      attested: 'ผู้เขียนให้คำรับรองแล้ว',
      verified: 'ตรวจสอบแล้ว',
    },
    rightsBasis: {
      original: 'ผลงานต้นฉบับ',
      licensed: 'เนื้อหาที่ได้รับอนุญาตให้ใช้',
      unknown: 'ไม่ได้ระบุที่มาของสิทธิ์',
    },
    note: {
      synthetic: 'นี่คือเนื้อหาตัวอย่าง ไม่ใช่เนื้อหาบรรณาธิการจริง',
      unverified: 'ไม่มีคำรับรองจากผู้เขียนหรือแหล่งอ้างอิง และยังไม่ได้ตรวจสอบข้อมูลสถานที่',
      attested: 'มีเพียงคำรับรองจากผู้เขียน ยังไม่ได้ตรวจสอบแหล่งอ้างอิงและข้อมูลสถานที่',
    },
    sources: (count) => `แหล่งอ้างอิง ${count} แหล่ง`,
    missingSources: 'ไม่ได้ระบุจำนวนแหล่งอ้างอิง',
    verifiedPlace: (date) => `ตรวจสอบข้อมูลสถานที่เมื่อ ${date}`,
    missingDate: 'ไม่ได้ระบุวันที่ตรวจสอบข้อมูลสถานที่',
  },
};
