import { type NextRequest } from 'next/server'
import { updateSession } from '@/utils/supabase/middleware'
import createMiddleware from 'next-intl/middleware'
import { routing } from './i18n/routing'

const handleI18nRouting = createMiddleware(routing)

export async function middleware(request: NextRequest) {
  // Create the i18n response (handles redirects and locale cookies)
  const i18nResponse = handleI18nRouting(request)
  
  // Propagate supabase cookies into the i18n response
  return await updateSession(request, i18nResponse)
}

export const config = {
  matcher: [
    // Enable a redirect to a matching locale at the root
    '/',
    
    // Set a cookie to remember the previous locale for all requests that have a locale prefix
    '/(zh|en|zh-TW|ja)/:path*',
    
    // Enable redirects that add a locale to any path missing it
    '/((?!_next|_vercel|api|auth|.*\\..*).*)'
  ],
}
