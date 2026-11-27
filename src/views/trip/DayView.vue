<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import { RouterLink } from 'vue-router'
import { ChevronLeft, ChevronRight, MapPin, Pencil } from 'lucide-vue-next'
import PageHeader from '../../components/PageHeader.vue'
import { amapSearchUrl, amapCity } from '../../lib/amap'
import { copyPlace, onZhClick } from '../../lib/copy'
import { useTrip } from '../../lib/tripContext'
import { withReadings } from '../../lib/zhReadings'
import { usePlanNow } from '../../lib/usePlanNow'

const props = defineProps<{ n: string }>()
const { guide, base } = useTrip()
// guide is reactive (stored plan can replace the bundled one after load or a save)
const days = computed(() => guide.value?.days ?? [])
const idx = computed(() => {
  const i = Number.parseInt(props.n, 10)
  return Number.isInteger(i) && i >= 0 && i < days.value.length ? i : 0
})
const day = computed(() => days.value[idx.value])
const { state } = usePlanNow(guide)
const nowItem = computed(() => {
  const s = state.value
  return s?.kind === 'during' && s.current.day === idx.value ? s.current.item : -1
})
watchEffect(() => { amapCity.value = day.value?.city ?? guide.value?.amapCity ?? '' })
</script>

<template>
  <p v-if="!day" class="py-16 text-center text-sm text-mute">ทริปนี้ยังไม่มีแผนรายวัน</p>
  <div v-else @click="onZhClick">
    <PageHeader :kicker="day.label" :title="day.title" :sub="day.transport" :accent="day.accent">
      <!-- the editor opens the same position; it maps the index to the draft's day id -->
      <RouterLink :to="`${base}/edit?day=${idx}`" class="btn-ghost mt-2 min-h-11 !px-3 !py-1 text-xs" @click.stop><Pencil class="size-3.5" /> แก้ไขแผน</RouterLink>
    </PageHeader>
    <div class="px-4">
      <p class="mb-3 text-xs text-mute">แตะคำภาษาจีน (พื้นสีฟ้า) = คัดลอก + ปุ่ม "ให้คนขับดู" / "Amap"</p>

      <ol class="relative space-y-3 border-l-2 pl-5" :style="{ borderColor: day.accent + '55' }">
        <li v-for="(it, i) in day.items" :key="`${idx}-${i}`" class="relative min-w-0">
          <span class="absolute top-4 -left-[1.72rem] size-3 rounded-full ring-4 ring-cream"
                :class="it.minor ? 'border-2 bg-white' : ''"
                :style="it.minor ? { borderColor: day.accent } : { background: day.accent }" />
          <div class="card !p-3.5" :class="i === nowItem ? 'ring-2' : ''" :style="i === nowItem ? { '--tw-ring-color': day.accent } : {}">
            <p class="text-xs font-bold" :style="{ color: day.accent }">
              {{ it.time }}
              <span v-if="i === nowItem" class="ml-1 rounded-full px-2 py-0.5 text-[0.65rem] text-white" :style="{ background: day.accent }">ตอนนี้</span>
            </p>
            <!-- title/body are sanitizeRich output: every doc passes normalizeDoc in useGuide before it reaches ctx.guide -->
            <h3 class="rich mt-0.5 leading-snug font-semibold">
              <span v-html="withReadings(it.title)" />
              <span v-for="(t, ti) in it.tags" :key="ti" :class="['tag', `tag-${t.kind}`]">{{ t.text }}</span>
            </h3>
            <div v-if="it.body" class="rich mt-1.5 text-sm leading-relaxed text-ink/85" v-html="withReadings(it.body)" />
          </div>
        </li>
      </ol>

      <div v-if="day.photos.length" class="mt-5 grid gap-3" :class="day.photos.length > 1 ? 'grid-cols-2' : ''">
        <figure v-for="(p, pi) in day.photos" :key="pi" class="min-w-0 overflow-hidden rounded-2xl bg-white shadow-sm">
          <img :src="p.src" :alt="p.caption" class="aspect-[4/3] w-full object-cover" loading="lazy" />
          <figcaption class="px-3 py-2 text-[0.7rem] [overflow-wrap:anywhere] text-mute">{{ p.caption }}</figcaption>
        </figure>
      </div>

      <div v-if="day.cards.length" class="mt-5 space-y-3">
        <section v-for="(c, ci) in day.cards" :key="ci" class="card">
          <div class="mb-1.5 flex items-start justify-between gap-2">
            <h3 class="min-w-0 font-bold [overflow-wrap:anywhere] text-navy">{{ c.title }}</h3>
            <a v-if="c.zh.length === 1" :href="amapSearchUrl(c.zh[0])" target="_blank" rel="noopener noreferrer" class="btn-ghost !px-2 !py-1 text-xs" @click.stop="copyPlace(c.zh[0])">
              <MapPin class="size-3.5" /> Amap
            </a>
          </div>
          <div class="rich text-sm leading-relaxed text-ink/85" v-html="withReadings(c.body)" />
        </section>
      </div>

      <nav class="mt-6 flex gap-3">
        <RouterLink v-if="idx > 0" :to="`${base}/day/${idx - 1}`" class="btn-ghost flex-1">
          <ChevronLeft class="size-4" /> {{ days[idx - 1].label }}
        </RouterLink>
        <RouterLink v-if="idx < days.length - 1" :to="`${base}/day/${idx + 1}`" class="btn-primary flex-1">
          {{ days[idx + 1].label }} <ChevronRight class="size-4" />
        </RouterLink>
      </nav>
    </div>
  </div>
</template>
