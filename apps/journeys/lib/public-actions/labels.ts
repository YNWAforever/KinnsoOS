import type { PublicLanguage } from '../seo/public-language.ts';

export type ActionLabels = {
  contact: string; creator: string; merchant: string; name: string; email: string; message: string; send: string;
  enquiryConsent: string; received: string;
  rsvp: string; rsvpConsent: string; registered: string;
  waitlist: string; waitlistConsent: string; joined: string;
  pending: string; invalid: string; limited: string; closed: string; failed: string;
};

export const actionLabels: Record<PublicLanguage, ActionLabels> = {
  en: {
    contact: 'Contact Kinnso', creator: 'Work with {name}', merchant: 'Contact this merchant',
    name: 'Name', email: 'Email address', message: 'Message (10–4,000 characters)', send: 'Send enquiry',
    enquiryConsent: 'I agree that Kinnso may use my details only to handle this enquiry.',
    received: 'Kinnso has received your enquiry.',
    rsvp: 'RSVP', rsvpConsent: 'Use my email only to register me for this session.',
    registered: 'You’re registered for this session.',
    waitlist: 'Join the waitlist', waitlistConsent: 'Use my email only for the next session’s waitlist.',
    joined: 'You’re on the waitlist.',
    pending: 'Submitting…', invalid: 'Check the fields and confirm your consent.',
    limited: 'Too many attempts. Please try again later.', closed: 'This form has closed. Refresh the page for the latest information.',
    failed: 'We couldn’t confirm your submission. Please check your connection and try again.',
  },
  'zh-HK': {
    contact: '聯絡 Kinnso', creator: '與 {name} 合作', merchant: '聯絡此商戶',
    name: '姓名', email: '電郵地址', message: '訊息（10 至 4,000 字）', send: '發送查詢',
    enquiryConsent: '我同意 Kinnso 只用我提供嘅資料處理今次查詢。', received: 'Kinnso 已收到你嘅查詢。',
    rsvp: '立即報名', rsvpConsent: '我同意只用呢個電郵地址報名參加今次活動。', registered: '你已成功報名參加今次活動。',
    waitlist: '加入等候名單', waitlistConsent: '我同意只用呢個電郵地址加入下次活動嘅等候名單。', joined: '你已加入等候名單。',
    pending: '提交緊…', invalid: '請檢查填寫嘅資料，並勾選同意選項。', limited: '嘗試次數過多，請稍後再試。',
    closed: '表格已關閉，請重新整理頁面查看最新資料。', failed: '暫時未能確認有冇收到資料，請檢查網絡連線後再試。',
  },
  'zh-tw': {
    contact: '聯絡 Kinnso', creator: '與 {name} 合作', merchant: '聯絡此商家',
    name: '姓名', email: '電子郵件地址', message: '訊息（10 至 4,000 字）', send: '傳送洽詢',
    enquiryConsent: '我同意 Kinnso 僅使用我提供的資料處理本次洽詢。', received: 'Kinnso 已收到你的洽詢。',
    rsvp: '立即報名', rsvpConsent: '我同意僅使用此電子郵件地址報名本次活動。', registered: '你已成功報名本次活動。',
    waitlist: '加入候補名單', waitlistConsent: '我同意僅使用此電子郵件地址加入下次活動的候補名單。', joined: '你已加入候補名單。',
    pending: '正在提交…', invalid: '請檢查填寫的資料，並勾選同意選項。', limited: '嘗試次數過多，請稍後再試。',
    closed: '表單已關閉，請重新整理頁面查看最新資訊。', failed: '目前無法確認是否收到資料，請檢查網路連線後再試。',
  },
  'zh-cn': {
    contact: '联系 Kinnso', creator: '与 {name} 合作', merchant: '联系此商家',
    name: '姓名', email: '电子邮箱地址', message: '留言（10 至 4,000 字）', send: '发送咨询',
    enquiryConsent: '我同意 Kinnso 仅使用我提供的资料处理本次咨询。', received: 'Kinnso 已收到你的咨询。',
    rsvp: '立即报名', rsvpConsent: '我同意仅使用此邮箱地址报名本次活动。', registered: '你已成功报名本次活动。',
    waitlist: '加入候补名单', waitlistConsent: '我同意仅使用此邮箱地址加入下次活动的候补名单。', joined: '你已加入候补名单。',
    pending: '正在提交…', invalid: '请检查填写的资料，并勾选同意选项。', limited: '尝试次数过多，请稍后再试。',
    closed: '表单已关闭，请刷新页面查看最新信息。', failed: '暂时无法确认是否收到资料，请检查网络连接后再试。',
  },
  ja: {
    contact: 'Kinnso に問い合わせる', creator: '{name}とコラボ', merchant: 'この事業者に問い合わせる',
    name: 'お名前', email: 'メールアドレス', message: 'メッセージ（10〜4,000文字）', send: 'お問い合わせを送信',
    enquiryConsent: 'Kinnso が入力内容をこのお問い合わせへの対応にのみ利用することに同意します。', received: 'Kinnso がお問い合わせを受け付けました。',
    rsvp: '参加登録', rsvpConsent: 'このセッションの参加登録にのみメールアドレスを利用することに同意します。', registered: 'このセッションへの参加登録が完了しました。',
    waitlist: 'ウェイトリストに登録', waitlistConsent: '次回セッションのウェイトリスト登録にのみメールアドレスを利用することに同意します。', joined: 'ウェイトリストに登録しました。',
    pending: '送信中…', invalid: '入力内容を確認し、同意欄にチェックを入れてください。', limited: '試行回数の上限に達しました。しばらくしてからもう一度お試しください。',
    closed: '受付を終了しました。ページを更新して最新情報をご確認ください。', failed: '送信を確認できませんでした。接続を確認してもう一度お試しください。',
  },
  ko: {
    contact: 'Kinnso에 문의하기', creator: '{name}와(과) 협업', merchant: '이 판매자에게 문의하기',
    name: '이름', email: '이메일 주소', message: '메시지 (10~4,000자)', send: '문의 보내기',
    enquiryConsent: 'Kinnso가 이번 문의 처리에만 입력한 정보를 사용하는 데 동의합니다.', received: 'Kinnso에서 문의를 접수했어요.',
    rsvp: '참가 신청', rsvpConsent: '이 세션 참가 신청에만 이메일 주소를 사용하는 데 동의합니다.', registered: '이 세션에 참가 신청을 완료했어요.',
    waitlist: '대기 명단 등록', waitlistConsent: '다음 세션 대기 명단 등록에만 이메일 주소를 사용하는 데 동의합니다.', joined: '대기 명단에 등록했어요.',
    pending: '제출 중…', invalid: '입력한 내용을 확인하고 동의란에 체크해 주세요.', limited: '시도 횟수가 너무 많아요. 잠시 후 다시 시도해 주세요.',
    closed: '접수가 마감됐어요. 페이지를 새로 고쳐 최신 정보를 확인해 주세요.', failed: '접수 여부를 확인할 수 없어요. 연결 상태를 확인하고 다시 시도해 주세요.',
  },
  th: {
    contact: 'ติดต่อ Kinnso', creator: 'ร่วมงานกับ {name}', merchant: 'ติดต่อผู้ประกอบการนี้',
    name: 'ชื่อ', email: 'ที่อยู่อีเมล', message: 'ข้อความ (10–4,000 ตัวอักษร)', send: 'ส่งคำถาม',
    enquiryConsent: 'ฉันยินยอมให้ Kinnso ใช้ข้อมูลของฉันเพื่อจัดการคำถามนี้เท่านั้น', received: 'Kinnso ได้รับคำถามของคุณแล้ว',
    rsvp: 'ลงทะเบียนเข้าร่วม', rsvpConsent: 'ฉันยินยอมให้ใช้อีเมลเพื่อลงทะเบียนเซสชันนี้เท่านั้น', registered: 'คุณลงทะเบียนเข้าร่วมเซสชันนี้แล้ว',
    waitlist: 'เข้าร่วมรายชื่อรอ', waitlistConsent: 'ฉันยินยอมให้ใช้อีเมลเพื่อเข้าร่วมรายชื่อรอสำหรับเซสชันถัดไปเท่านั้น', joined: 'คุณอยู่ในรายชื่อรอแล้ว',
    pending: 'กำลังส่ง…', invalid: 'โปรดตรวจสอบข้อมูลและทำเครื่องหมายในช่องยินยอม', limited: 'คุณลองหลายครั้งเกินไป โปรดลองใหม่ภายหลัง',
    closed: 'ปิดรับข้อมูลแล้ว โปรดรีเฟรชหน้าเพื่อดูข้อมูลล่าสุด', failed: 'ไม่สามารถยืนยันการส่งข้อมูลได้ โปรดตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง',
  },
};
