import { VaultAuthError } from './vaultRepo'

/**
 * Deleting a trip wipes its expenses, clothes, outfits, checklist and bookings for good.
 * Trips that have a built-in guide (the real ones) must have their name typed to confirm;
 * a throw-away trip only needs one extra tap.
 */
export function needsTypedName(hasGuide: boolean): boolean {
  return hasGuide
}

export function deleteAllowed(name: string, typed: string, hasGuide: boolean): boolean {
  if (!needsTypedName(hasGuide)) return true
  return typed.trim() !== '' && typed.trim() === name.trim()
}

/**
 * Permanent delete through the repo. Supabase deletes only via rpc trip_delete (migration 011), which needs the
 * vault token when the trip has a vault: a VaultAuthError means "ask for the code, then call again with the new token".
 */
export async function deleteTripForGood(
  remove: (id: string, who: { slug: string; token: string | null }) => Promise<void>,
  trip: { id: string; slug: string },
  token: string | null,
): Promise<'ok' | 'needs_unlock'> {
  try {
    await remove(trip.id, { slug: trip.slug, token })
    return 'ok'
  } catch (e) {
    if (e instanceof VaultAuthError) return 'needs_unlock'
    throw e
  }
}
