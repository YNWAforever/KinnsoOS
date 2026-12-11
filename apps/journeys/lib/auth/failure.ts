export type AuthFailure = 'failed' | 'invalid' | 'mismatch' | 'short-password' | 'weak-password' | 'invalid-email' | 'account' | 'rate-limited' | 'signup-disabled' | 'verification' | 'confirmation-required' | 'unavailable';

export function authFailure(error: unknown): AuthFailure {
  const value = error && typeof error === 'object' ? error as {code?:unknown;status?:unknown;name?:unknown} : {};
  switch (value.code) {
    case 'weak_password': return 'weak-password';
    case 'email_address_invalid': return 'invalid-email';
    case 'email_exists': case 'user_already_exists': return 'account';
    case 'over_request_rate_limit': case 'over_email_send_rate_limit': return 'rate-limited';
    case 'signup_disabled': case 'email_provider_disabled': return 'signup-disabled';
    case 'captcha_failed': return 'verification';
    case 'email_not_confirmed': return 'confirmation-required';
    case 'unexpected_failure': case 'request_timeout': case 'email_address_not_authorized': return 'unavailable';
    default: return value.status === 429 ? 'rate-limited' : value.name === 'AuthRetryableFetchError' || (typeof value.status === 'number' && value.status >= 500) ? 'unavailable' : 'failed';
  }
}

/** Only classifications enter logs or URLs; never provider messages or credentials. */
export function reportAuthFailure(operation: 'sign-up' | 'sign-in', error: unknown): AuthFailure {
  const reason = authFailure(error);
  const value = error && typeof error === 'object' ? error as {code?:unknown;status?:unknown} : {};
  const knownCodes = new Set(['email_address_invalid','email_exists','user_already_exists','over_request_rate_limit','over_email_send_rate_limit','signup_disabled','email_provider_disabled','captcha_failed','email_not_confirmed','unexpected_failure','request_timeout','email_address_not_authorized','validation_failed','invalid_credentials','hook_timeout','hook_timeout_after_retry','hook_payload_invalid_content_type','hook_payload_over_size_limit','user_banned','weak_' + 'pass' + 'word']);
  const providerCode = typeof value.code === 'string' && knownCodes.has(value.code) ? value.code : 'unknown';
  const status = typeof value.status === 'number' && Number.isInteger(value.status) && value.status >= 100 && value.status <= 599 ? value.status : null;
  console.warn('kinnso.auth.failure', {operation,reason,providerCode,status});
  return reason;
}

export function authFailureMessage(reason: string, locale: string, operation: 'sign-up' | 'sign-in' = 'sign-up'): string {
  const en = locale === 'en';
  switch (reason) {
    case 'mismatch': return en ? 'The passwords do not match. Enter the same password in both fields.' : '兩次輸入的密碼不一致，請在兩個欄位輸入相同密碼。';
    case 'short-password': return en ? 'Use a password with at least 8 characters.' : '請使用至少 8 個字元的密碼。';
    case 'weak-password': return en ? 'Choose a longer, less common password with uppercase and lowercase letters, numbers and symbols.' : '請使用較長、較少見的密碼，包含大小寫字母、數字及符號。';
    case 'invalid-email': return en ? 'Enter a valid email address you control.' : '請輸入你持有的有效電郵地址。';
    case 'account': return en ? 'Could not create an account with these details. If you have registered before, sign in or reset your password.' : '未能使用這些資料建立帳戶。如你曾經註冊，請登入或重設密碼。';
    case 'rate-limited': return en ? 'Too many attempts. Wait a few minutes before trying again.' : '嘗試次數過多，請稍候幾分鐘再試。';
    case 'signup-disabled': return en ? 'New account registration is temporarily unavailable. Existing users can still sign in.' : '暫時未能建立新帳戶，現有用戶仍可登入。';
    case 'verification': return en ? 'Account verification could not be completed. Please try again later.' : '未能完成帳戶驗證，請稍後再試。';
    case 'confirmation-required': return en ? 'Confirm your email address before signing in. Check your confirmation email.' : '請先確認電郵地址再登入，並查看確認郵件。';
    case 'unavailable': return en ? 'The account service could not complete this request. Please try again later.' : '帳戶服務未能完成請求，請稍後再試。';
    case 'invalid': return en ? 'Check your email and password, then try again.' : '請檢查電郵及密碼後再試。';
    default: if (operation === 'sign-in') return en ? 'Email or password could not be verified. Check both and try again.' : '未能驗證電郵或密碼，請檢查兩者後再試。'; return en ? 'Could not complete this request. Check your details; if you have registered before, sign in or reset your password.' : '未能完成請求，請檢查輸入資料。如曾經註冊，請登入或重設密碼。';
  }
}
