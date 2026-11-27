import { computed, getCurrentScope, onScopeDispose, ref, toValue, type MaybeRefOrGetter } from 'vue'
import type { Guide } from '../trips/registry'
import { buildTimeline, clockOverride, nowState } from './now'

/** Plain text from the bundled trip-book HTML (titles are trusted, this is only for display). */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Reactive "where are we in the plan" for the trip guide; ticks every 30 s and follows guide changes. */
export function usePlanNow(guide: MaybeRefOrGetter<Guide | null>) {
  const fixed = typeof location === 'undefined' ? null : clockOverride(location.search)
  const now = ref(fixed ?? Date.now())
  const timer = fixed === null ? setInterval(() => { now.value = Date.now() }, 30_000) : undefined
  if (getCurrentScope()) onScopeDispose(() => clearInterval(timer))

  const timeline = computed(() => {
    const g = toValue(guide)
    return g ? buildTimeline(g.days) : []
  })
  const state = computed(() => nowState(timeline.value, now.value))
  return { state, now, timeline }
}
