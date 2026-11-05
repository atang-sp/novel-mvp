export function authErrorKey(error: { code?: string; status?: number; name?: string }): 'authInvalidCredentials' | 'authEmailNotConfirmed' | 'authRateLimit' | 'authNetworkError' | 'authFailed' {
  if (error.code === 'invalid_credentials') return 'authInvalidCredentials';
  if (error.code === 'email_not_confirmed') return 'authEmailNotConfirmed';
  if (error.status === 429 || error.code === 'over_request_rate_limit' || error.code === 'over_email_send_rate_limit') return 'authRateLimit';
  if (error.name === 'AuthRetryableFetchError' && (!error.status || error.status >= 500)) return 'authNetworkError';
  return 'authFailed';
}
