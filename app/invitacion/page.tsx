import { redirect } from 'next/navigation'

// El enlace de la invitación lleva al login con el token: allí se crea la cuenta o se entra.
export default function InvitacionPage({ searchParams }: { searchParams: { token?: string } }) {
  redirect(searchParams.token ? `/login?invite=${encodeURIComponent(searchParams.token)}` : '/login')
}
