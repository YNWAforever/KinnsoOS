import Link from 'next/link'
import { notFound } from 'next/navigation'
import { BookingPilotConsole } from '@/components/kinnso/admin/bookings/BookingPilotConsole'
import { requireOpsPage } from '@/lib/admin/guard'
import { getBookingPilotConsole } from '@/lib/bookings/booking-pilot-console'
import { isLocale } from '@/lib/i18n/config'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export default async function BookingPilotPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  if (!isLocale(locale)) notFound()
  const supabase = await createSupabaseServerClient()
  await requireOpsPage(supabase, locale)
  const data = await getBookingPilotConsole(supabase).catch(() => null)
  const chinese = locale === 'zh-hk' || locale === 'zh-tw'
  return (
    <main className="k-container space-y-5 py-10">
      <Link href={`/${locale}/admin/bookings`} className="k-btn-ghost">{chinese ? '返回預訂' : 'Back to bookings'}</Link>
      <h1 className="text-3xl font-black text-kinnso-ink">{chinese ? '預訂試行批准' : 'Booking pilot approvals'}</h1>
      {!data ? <p role="alert">{chinese ? '未能載入批准資料。' : 'Could not load pilot approvals.'}</p>
        : <BookingPilotConsole locale={locale} data={data} />}
    </main>
  )
}
