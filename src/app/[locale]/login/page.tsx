import LoginForm from './LoginForm'
import { emailSignupEnabled } from '@/lib/feature-flags'

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string; next?: string; tab?: string }>
}) {
  const query = await searchParams
  return (
    <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
      <LoginForm
        signupInitially={query.tab === 'signup'}
        signupEnabled={emailSignupEnabled()}
        errorMessage={query?.error}
        infoMessage={query?.message}
        discourseEnabled={process.env.DISCOURSE_SSO_ENABLED === 'true'}
        nextPath={query.next?.startsWith('/') && !query.next.startsWith('//') ? query.next : '/stories'}
      />
    </div>
  )
}
