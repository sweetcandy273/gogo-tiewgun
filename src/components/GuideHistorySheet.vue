<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { computed, onMounted, ref } from 'vue'
import { History, RotateCcw, X } from 'lucide-vue-next'
import type { HistoryEntry } from '../lib/guideRepo'
import type { HistoryResult } from '../lib/useGuideEditor'

/**
 * Bottom sheet listing the saved versions (newest first, up to 30) with "กู้คืน" + confirm (AC-29/30).
 * `load` is useGuideEditor().history; the parent runs the restore on `restore` and closes the sheet when it is done.
 */
const props = withDefaults(defineProps<{
  load: () => Promise<HistoryResult>
  /** version currently stored (marked "ปัจจุบัน", cannot be restored) */
  current?: number
  /** the draft has unsaved edits → the confirm warns they will be replaced */
  dirty?: boolean
  /** a restore is running */
  busy?: boolean
}>(), { current: 0, dirty: false, busy: false })

const emit = defineEmits<{ restore: [version: number]; unlock: []; close: [] }>()

const entries = ref<HistoryEntry[]>([])
const loading = ref(true)
const failure = ref<{ reason: string; message: string } | null>(null)
const confirming = ref<number | null>(null)

const sorted = computed(() => [...entries.value].sort((a, b) => b.version - a.version).slice(0, 30))

const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
function when(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${hm}`
}

async function refresh() {
  loading.value = true
  failure.value = null
  try {
    const r = await props.load()
    if (r.ok) entries.value = r.entries
    else failure.value = { reason: r.reason, message: r.message }
  } finally {
    loading.value = false
  }
}

function confirmRestore(v: number) {
  confirming.value = null
  emit('restore', v)
}

onMounted(refresh)
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('close')">
    <div class="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 sm:rounded-3xl" v-sheet role="dialog" aria-modal="true" aria-label="ประวัติการแก้ไข"
         style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" tabindex="-1" @keydown.esc="emit('close')">
      <div class="mb-4 flex items-center justify-between">
        <h2 class="flex items-center gap-2 text-lg font-bold"><History class="size-5 text-navy" /> ประวัติการแก้ไข</h2>
        <button type="button" class="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="emit('close')"><X class="size-5" /></button>
      </div>

      <p v-if="loading" class="py-6 text-center text-sm text-mute">กำลังโหลด…</p>

      <div v-else-if="failure" class="space-y-3 py-2 text-center" role="alert">
        <p class="text-sm text-brick">{{ failure.message }}</p>
        <button v-if="failure.reason === 'auth'" type="button" class="btn-primary w-full" @click="emit('unlock')">ใส่รหัส</button>
        <button v-else type="button" class="btn-ghost w-full" @click="refresh">ลองใหม่</button>
      </div>

      <p v-else-if="!sorted.length" class="py-6 text-center text-sm text-mute">ยังไม่เคยบันทึก (ตอนนี้ใช้แผนจากแอป)</p>

      <ul v-else class="space-y-2">
        <li v-for="h in sorted" :key="h.version" class="card !p-3">
          <div class="flex items-center gap-3">
            <div class="min-w-0 flex-1">
              <p class="text-sm font-semibold">
                v{{ h.version }} <span class="font-normal text-mute">· {{ when(h.saved_at) }}</span>
                <span v-if="h.version === current" class="ml-1 rounded-full bg-navy/10 px-2 py-0.5 text-xs text-navy">ปัจจุบัน</span>
              </p>
              <p v-if="h.note" class="line-clamp-2 text-xs break-words text-ink/70">{{ h.note }}</p>
            </div>
            <button v-if="h.version !== current && confirming !== h.version" type="button" class="btn-ghost min-h-11 shrink-0"
                    :disabled="busy" @click="confirming = h.version"><RotateCcw class="size-4" /> กู้คืน</button>
          </div>
          <div v-if="confirming === h.version" class="mt-2 space-y-2 rounded-xl bg-sand p-3">
            <p class="text-sm">กู้คืน v{{ h.version }} เป็นเวอร์ชันใหม่? เวอร์ชันเก่ายังอยู่ครบ</p>
            <p v-if="dirty" class="text-xs font-semibold text-brick">การแก้ไขที่ยังไม่บันทึกจะถูกแทนที่</p>
            <div class="flex gap-2">
              <button type="button" class="btn-ghost min-h-11 flex-1" @click="confirming = null">ไม่</button>
              <button type="button" class="btn-primary min-h-11 flex-1" :disabled="busy" @click="confirmRestore(h.version)">
                {{ busy ? 'กำลังกู้คืน…' : 'ยืนยันกู้คืน' }}
              </button>
            </div>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
