import type { Locale } from '@/lib/i18n/config'

export function payoutReconciliationCopy(locale: Locale) {
  const chinese = locale === 'zh-hk' || locale === 'zh-tw'
  return {
    title: chinese ? '預訂結算與付款對帳' : 'Booking payout reconciliation',
    booking: chinese ? '預訂' : 'Booking',
    bookings: chinese ? '預訂列表' : 'Bookings',
    export: chinese ? '下載本頁 CSV' : 'Download this page as CSV',
    next: chinese ? '下一頁' : 'Next page',
    empty: chinese ? '沒有結算記錄。' : 'No settlement records.',
    unavailable: chinese ? '無法載入對帳資料。' : 'Could not load reconciliation.',
    invalid: chinese ? '篩選條件無效。' : 'Invalid reconciliation filter.',
    reference: chinese ? '外部參考編號' : 'External reference',
    amount: chinese ? '金額（最小貨幣單位）' : 'Amount in minor units',
    currency: chinese ? '貨幣' : 'Currency',
    reason: chinese ? '原因' : 'Reason',
    result: chinese ? '結果' : 'Outcome',
    record: chinese ? '記錄憑證' : 'Record receipt',
    recorded: chinese ? '憑證已記錄。' : 'Receipt recorded.',
    replayed: chinese ? '此憑證已記錄。' : 'Receipt already recorded.',
    failed: chinese ? '轉帳或入帳失敗' : 'Transfer or posting failed',
    paid: chinese ? '已付款或入帳' : 'Paid or posted',
    recovered: chinese ? '款項已收回或沖銷' : 'Recovered or reversed',
    legs: {
      merchant: chinese ? '商戶付款' : 'Merchant payout',
      creator: chinese ? '創作者佣金' : 'Creator commission',
      platform: chinese ? 'Kinnso 入帳' : 'Kinnso commission posting',
    },
    states: {
      not_due: chinese ? '無應付金額' : 'Not due',
      recovered: chinese ? '已收回' : 'Recovered',
      recovery_required: chinese ? '待收回' : 'Recovery required',
      void: chinese ? '退款後不再應付' : 'Not payable after refund',
      legacy_paid: chinese ? '歷史付款，無憑證' : 'Legacy paid, no receipt',
      paid: chinese ? '已記錄付款' : 'Paid recorded',
      review_required: chinese ? '待查核' : 'Review required',
      awaiting_completion: chinese ? '等待預訂完成' : 'Awaiting booking completion',
      retry_required: chinese ? '上次轉帳失敗' : 'Last attempt failed',
      pending: chinese ? '待記錄' : 'Pending',
    },
    issues: {
      settlement_missing: chinese ? '缺少結算記錄' : 'Missing settlement',
      settlement_mismatch: chinese ? '結算金額或貨幣不符' : 'Settlement amounts or currency do not balance',
      payment_evidence_missing: chinese ? '缺少付款憑證' : 'Verified payment evidence missing',
      payment_exception_open: chinese ? '付款異常待處理' : 'Open payment exception',
      refund_evidence_missing: chinese ? '缺少退款憑證' : 'Refund evidence missing',
      booking_status_mismatch: chinese ? '預訂狀態不符' : 'Settlement on an incompatible booking status',
      settlement_disputed: chinese ? '有結算爭議' : 'Settlement disputed',
      settlement_status_mismatch: chinese ? '結算狀態不符' : 'Settlement status does not match its legs',
    },
  }
}
