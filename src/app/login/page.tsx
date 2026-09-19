import LoginForm from './LoginForm'

export default function LoginPage({
  searchParams,
}: {
  searchParams: { error?: string; message?: string }
}) {
  return (
    <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
      <LoginForm
        errorMessage={searchParams?.error}
        infoMessage={searchParams?.message}
      />
    </div>
  )
}
