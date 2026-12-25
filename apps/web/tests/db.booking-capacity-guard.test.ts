import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const sql = readFileSync(
  join(process.cwd(), '../../supabase/migrations/20261225120000_booking_capacity_and_payment_guard.sql'),
  'utf8',
)

describe('booking capacity and payment guard migration', () => {
  it('locks the availability row before checking capacity and never clamps booked_count', () => {
    expect(sql).toMatch(/from public\.experience_availability\s+where id = v_availability_id\s+for update/)
    expect(sql).toContain('v_availability.booked_count + v_qty > v_availability.capacity')
    expect(sql).toContain("v_availability.status <> 'open' or v_availability.date < current_date")
    expect(sql).not.toContain('least(booked_count')
    expect(sql).not.toContain("'overbooked'")
  })

  it('checks provider payment identity, currency and amount before confirmation', () => {
    expect(sql).toContain('where stripe_payment_intent_id = p_stripe_payment_intent_id')
    expect(sql).toContain('p_amount_total <> v_expected_minor or upper(p_currency) <> upper(v_currency)')
    expect(sql).toContain('payment_intent_conflict')
    expect(sql).toContain('payment_amount_mismatch')
    expect(sql).toContain('payment_details_missing')
  })

  it('keeps the booking pending and records an idempotent exception plus one audit event', () => {
    expect(sql).toContain('create table if not exists public.booking_payment_exceptions')
    expect(sql).toContain('booking_id uuid primary key')
    expect(sql).toContain('on conflict (booking_id) do nothing')
    expect(sql).toContain("'payment_confirmation_exception'")
    expect(sql).toContain("return jsonb_build_object('outcome', 'payment_exception'")
  })

  it('restricts the new objects and RPC to intended roles', () => {
    expect(sql).toContain('alter table public.booking_payment_exceptions enable row level security')
    expect(sql).toContain('revoke all on table public.booking_payment_exceptions from public, anon, authenticated')
    expect(sql).toContain('grant select on table public.booking_payment_exceptions to authenticated')
    expect(sql).toContain('grant execute on function public.confirm_booking_from_webhook(text, text, bigint, text)')
    expect(sql).toContain('to service_role;')
    expect(sql).not.toContain('grant execute on function public.confirm_booking_from_webhook(text, text, bigint, text)\n  to anon')
  })

  it('allows the existing admin refund RPC to resolve a paid over-capacity exception without requiring a settlement', () => {
    expect(sql).toContain("if v_status = 'pending_payment' then")
    expect(sql).toContain('from public.booking_payment_exceptions')
    expect(sql).toContain("if not found or v_exception_status <> 'open' then raise exception 'bad_transition'; end if")
    expect(sql).toContain("elsif v_status in ('confirmed', 'completed') then")
    expect(sql).toContain("set status = 'resolved', resolved_at = now(), updated_at = now()")
  })
})
