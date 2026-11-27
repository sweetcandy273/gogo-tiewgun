<script setup lang="ts">
import { computed, provide, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { CalendarDays, Info, Languages, LayoutGrid, Plus, Shirt, Ticket, Wallet } from 'lucide-vue-next'
import QuickExpense from '../../components/QuickExpense.vue'
import { errMessage, repo } from '../../lib/repo'
import { readTripCache, writeTripCache } from '../../lib/tripCache'
import { TripKey, type TripCtx } from '../../lib/tripContext'
import type { Trip } from '../../lib/types'
import { useGuideLoader } from '../../lib/useGuide'

const props = defineProps<{ slug: string }>()
const router = useRouter()
const route = useRoute()
const quickOpen = ref(false)
// pages with their own add button (and the plan editor, which has its own save bar) don't get the quick one
const NO_QUICK = new Set(['expenses', 'outfits', 'bookings', 'edit', 'edit-day', 'edit-phrases'])
const showQuick = computed(() => !!trip.value && !NO_QUICK.has(String(route.name)))
const trip = ref<Trip | null>(null)
const error = ref<string | null>(null)
const stale = ref(false)

const tripRef = computed<Trip>({
  get: () => trip.value as Trip,
  set: (v) => { trip.value = v },
})
// plan: stored doc → cache → bundled, normalized once here (one guide_get per slug)
const { guide, meta, applySaved, reloadGuide } = useGuideLoader(() => props.slug)
const base = computed(() => `/t/${props.slug}`)

// provide a stable object; children read .trip (writable ref), .guide/.meta (reactive) and .base (snapshot)
const ctx: TripCtx = { trip: tripRef, guide, meta, base: base.value, applySaved, reloadGuide }
provide(TripKey, ctx)

async function load() {
  // show the copy kept on this device right away, then refresh from the server
  // (so a slow or missing connection never blocks the guide)
  const cached = readTripCache(props.slug)
  if (cached) {
    trip.value = cached
    stale.value = true
    ctx.base = `/t/${props.slug}`
  }
  try {
    const t = await repo.getTrip(props.slug)
    if (!t || t.deleted_at) { await router.replace('/'); return } // missing or in the trash
    trip.value = t
    stale.value = false
    writeTripCache(t)
    ctx.base = `/t/${props.slug}`
  } catch (e) {
    if (!cached) error.value = errMessage(e) // with a cached copy we stay on it (offline)
  }
}
watch(() => props.slug, () => { trip.value = null; void load() }, { immediate: true })

const tabs = computed(() => [
  { to: '/', label: 'ทริป', icon: LayoutGrid, show: true },
  { to: base.value, label: 'แผนเที่ยว', icon: CalendarDays, show: !!guide.value, exact: true },
  { to: `${base.value}/bookings`, label: 'จอง', icon: Ticket, show: !!guide.value },
  { to: `${base.value}/expenses`, label: 'ค่าใช้จ่าย', icon: Wallet, show: true },
  { to: `${base.value}/outfits`, label: 'ชุด', icon: Shirt, show: true },
  { to: `${base.value}/phrases`, label: 'คำศัพท์', icon: Languages, show: !!guide.value?.phrases.length },
  { to: `${base.value}/info`, label: 'ข้อมูล', icon: Info, show: !!guide.value },
].filter((t) => t.show))
</script>

<template>
  <div class="mx-auto min-h-dvh max-w-2xl pb-24">
    <p v-if="stale" class="m-4 rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">ออฟไลน์ · แสดงแผนที่บันทึกไว้ในเครื่อง (ค่าใช้จ่ายและข้อมูลจองอาจยังไม่อัปเดต)</p>
    <p v-if="error" class="m-4 rounded-xl bg-rose-100 px-3 py-2 text-sm text-rose-800">{{ error }}</p>
    <p v-else-if="!trip" class="py-16 text-center text-sm text-mute">กำลังโหลด…</p>
    <RouterView v-else :key="slug" />
  </div>

  <button v-if="showQuick" class="fixed right-5 bottom-24 z-30 flex items-center gap-1.5 rounded-full bg-brick py-3 pr-4 pl-3.5 font-semibold text-white shadow-lg active:scale-95"
          aria-label="จดค่าใช้จ่ายด่วน" @click="quickOpen = true">
    <Plus class="size-5" /> จดเงิน
  </button>
  <QuickExpense v-if="quickOpen && trip" :trip="trip" @close="quickOpen = false" />

  <nav class="fixed inset-x-0 bottom-0 z-30 border-t border-black/5 bg-white/95 backdrop-blur" style="padding-bottom: env(safe-area-inset-bottom)">
    <div class="mx-auto grid max-w-2xl" :style="{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }">
      <RouterLink v-for="t in tabs" :key="t.to" :to="t.to"
        class="flex flex-col items-center gap-0.5 py-2 text-[0.7rem] font-medium text-mute"
        :exact-active-class="t.exact ? '!text-navy' : ''" :active-class="t.exact || t.to === '/' ? '' : '!text-navy'">
        <component :is="t.icon" class="size-5" />
        {{ t.label }}
      </RouterLink>
    </div>
  </nav>
</template>
