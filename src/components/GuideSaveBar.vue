<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { AlertTriangle, Check, Copy, History, Lock, RefreshCw, WifiOff } from 'lucide-vue-next'
import { DOC_WARN_BYTES } from '../lib/guideDoc'
import { NOTE_MAX, type EditorError } from '../lib/useGuideEditor'

/**
 * Sticky save bar for the plan editor (sits above the trip tab bar). Pure view: the edit view passes the
 * useGuideEditor state in and handles the events (save / reload / copy / unlock / history / jump).
 */
const props = withDefaults(defineProps<{
  dirty: boolean
  saving?: boolean
  bytes: number
  /** validateDoc results: block saving, tap one to jump to it */
  errors?: { path: string; msg: string }[]
  error?: EditorError | null
  conflict?: number | null
  /** version just saved → "บันทึกแล้ว" */
  savedVersion?: number | null
  needsUnlock?: boolean
  /** SQL 010 is not installed: saving cannot work, the button is disabled with an explanation */
  sqlMissing?: boolean
  /** false when the draft could not be kept on this device */
  draftStored?: boolean
  /** entries/keys of the stored plan dropped on load (unsafe photos, unknown keys): saving makes that permanent */
  dropped?: number
}>(), { saving: false, errors: () => [], error: null, conflict: null, savedVersion: null, needsUnlock: false, sqlMissing: false, draftStored: true, dropped: 0 })

const emit = defineEmits<{
  save: [note: string]
  /** user confirmed dropping the draft for the latest stored plan */
  reload: []
  /** copy the draft as text ("คัดลอกแผนของฉัน") */
  copy: []
  unlock: []
  history: []
  jump: [path: string]
}>()

const note = ref('')
const confirmReload = ref(false)
// a successful save consumes the note
watch(() => props.savedVersion, (v) => { if (v != null) note.value = '' })
watch(() => props.conflict, () => { confirmReload.value = false })

const kb = computed(() => `${Math.max(1, Math.round(props.bytes / 1000))} kB`)
const big = computed(() => props.bytes >= DOC_WARN_BYTES)
const blocked = computed(() => props.errors.length > 0)
const canSave = computed(() => !props.saving && !blocked.value && props.conflict == null && !props.needsUnlock && !props.sqlMissing)
/** non-conflict error line (conflict has its own banner) */
const message = computed(() => (props.error && props.error.kind !== 'conflict' ? props.error : null))

function submit() {
  if (canSave.value) emit('save', note.value)
}
</script>

<template>
  <div class="sticky z-20 -mx-4 mt-4 border-t border-black/5 bg-cream/95 px-4 pt-3 pb-3 backdrop-blur"
       style="bottom: calc(4.25rem + env(safe-area-inset-bottom))">
    <!-- conflict banner (AC-32) -->
    <div v-if="conflict != null" class="mb-2 rounded-xl bg-brick/10 p-3 text-sm text-brick" role="alert">
      <p class="flex items-center gap-1.5 font-semibold"><AlertTriangle class="size-4 shrink-0" /> มีคนแก้ไปแล้ว (v{{ conflict }})</p>
      <p class="mt-0.5 text-xs text-ink/70">การแก้ไขของคุณยังอยู่ในเครื่อง แต่บันทึกทับไม่ได้</p>
      <div v-if="!confirmReload" class="mt-2 flex gap-2">
        <button type="button" class="btn-ghost min-h-11 flex-1" @click="confirmReload = true"><RefreshCw class="size-4" /> โหลดล่าสุด</button>
        <button type="button" class="btn-ghost min-h-11 flex-1" @click="emit('copy')"><Copy class="size-4" /> คัดลอกแผนของฉัน</button>
      </div>
      <div v-else class="mt-2 space-y-2">
        <p class="text-xs font-semibold text-ink">ทิ้งการแก้ไขของฉัน?</p>
        <div class="flex gap-2">
          <button type="button" class="btn-ghost min-h-11 flex-1" @click="confirmReload = false">ไม่ทิ้ง</button>
          <button type="button" class="btn-danger min-h-11 flex-1" @click="confirmReload = false; emit('reload')">ทิ้งแล้วโหลด</button>
        </div>
      </div>
    </div>

    <!-- validation errors: tap to jump -->
    <ul v-if="errors.length" class="mb-2 max-h-28 space-y-1 overflow-y-auto text-sm text-brick">
      <li v-for="e in errors" :key="e.path + e.msg">
        <button type="button" class="min-h-11 w-full rounded-lg px-2 py-1 text-left hover:bg-brick/10" @click="emit('jump', e.path)">• {{ e.msg }}</button>
      </li>
    </ul>

    <p v-if="message" class="mb-2 flex items-center gap-1.5 rounded-xl bg-sand px-3 py-2 text-sm text-brick" role="alert">
      <WifiOff v-if="message.kind === 'offline'" class="size-4 shrink-0" />
      <Lock v-else-if="message.kind === 'auth'" class="size-4 shrink-0" />
      <AlertTriangle v-else class="size-4 shrink-0" />
      <span class="flex-1">{{ message.message }}</span>
      <button v-if="message.kind === 'auth'" type="button" class="btn-ghost min-h-11 !px-3 !py-1.5" @click="emit('unlock')">ใส่รหัส</button>
    </p>
    <p v-if="sqlMissing" class="mb-2 flex items-start gap-1.5 rounded-xl bg-sand px-3 py-2 text-sm text-brick" role="alert">
      <AlertTriangle class="mt-0.5 size-4 shrink-0" />
      <span>บันทึกไม่ได้ เพราะยังไม่ได้รัน SQL 010 (แผนเที่ยว) ใน Supabase ให้เจ้าของระบบรันก่อน</span>
    </p>
    <p v-if="dropped > 0" class="mb-2 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">
      <AlertTriangle class="mt-0.5 size-4 shrink-0" />
      <span>แผนที่บันทึกไว้มี {{ dropped }} รายการที่แอปอ่านไม่ได้หรือไม่ปลอดภัย (เช่น รูปจากที่อื่น) ถ้าบันทึกต่อ รายการเหล่านี้จะหายไป</span>
    </p>
    <p v-if="!draftStored" class="mb-2 text-xs text-brick">เก็บร่างในเครื่องไม่ได้ ถ้าปิดหน้านี้การแก้ไขจะหาย</p>

    <div class="mb-2 flex items-center justify-between text-xs">
      <span v-if="dirty" class="font-semibold text-brick">ยังไม่บันทึก · <span :class="big ? 'text-amber-600' : 'text-mute'">{{ kb }}</span></span>
      <span v-else-if="savedVersion != null" class="flex items-center gap-1 font-semibold text-navy"><Check class="size-4" /> บันทึกแล้ว (v{{ savedVersion }})</span>
      <span v-else class="text-mute">ไม่มีการแก้ไข · <span :class="big ? 'text-amber-600' : ''">{{ kb }}</span></span>
      <button type="button" class="flex min-h-11 items-center gap-1 px-2 font-semibold text-navy" @click="emit('history')"><History class="size-4" /> ประวัติ</button>
    </div>

    <form class="flex gap-2" @submit.prevent="submit">
      <div class="min-w-0 flex-1">
        <input v-model="note" class="field w-full min-w-0 !py-2 text-sm" :maxlength="NOTE_MAX" placeholder="โน้ต (ถ้ามี) เช่น ย้ายวันที่ 3" aria-label="โน้ตการแก้ไข" />
        <p v-if="note.length >= NOTE_MAX - 20" class="mt-0.5 text-right text-[0.65rem] text-mute">{{ note.length }}/{{ NOTE_MAX }}</p>
      </div>
      <button v-if="needsUnlock" type="button" class="btn-primary min-h-11 shrink-0" @click="emit('unlock')"><Lock class="size-4" /> ใส่รหัส</button>
      <button v-else class="btn-primary min-h-11 shrink-0" :disabled="!canSave">{{ saving ? 'กำลังบันทึก…' : 'บันทึก' }}</button>
    </form>
  </div>
</template>
