<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { computed, reactive, ref } from 'vue'
import { Plus, Trash2, X } from 'lucide-vue-next'
import MarkupField from './MarkupField.vue'
import { TAG_KINDS, TIME_RE, TZ_RE, type TagKind } from '../lib/guideDoc'
import { newId, type DraftItem } from '../lib/guideEdit'
import { plainText } from '../lib/richText'

/** Add / edit one plan item. Emits a complete DraftItem (same id when editing). */
const props = defineProps<{ item: DraftItem | null }>()
const emit = defineEmits<{ save: [item: DraftItem]; delete: []; close: [] }>()

const KIND_LABEL: Record<TagKind, string> = { ok: 'ยืนยันแล้ว', new: 'ใหม่', est: 'ประมาณ', chk: 'ต้องเช็ก', nav: 'นำทาง' }
const isKind = (k: string): k is TagKind => (TAG_KINDS as readonly string[]).includes(k)

const f = reactive({
  time: props.item?.time ?? '',
  title: props.item?.title ?? '',
  body: props.item?.body ?? '',
  zh: (props.item?.zh ?? []).join('\n'),
  tags: (props.item?.tags ?? []).map((t) => ({ key: newId(), kind: (isKind(t.kind) ? t.kind : 'ok') as TagKind, text: t.text })),
  minor: props.item?.minor ?? false,
  tz: props.item?.tz ?? '',
})
const touched = ref(false)
const confirmDelete = ref(false)

function addTag() { f.tags.push({ key: newId(), kind: 'chk', text: '' }) }
function removeTag(key: string) { f.tags = f.tags.filter((t) => t.key !== key) }

// same rules and messages as validateDoc (lib/guideDoc.ts), shown before the draft is touched
const errors = computed(() => {
  const e: string[] = []
  if (!TIME_RE.test(f.time.trim())) e.push('เวลาต้องเป็น HH:MM หรือเว้นว่าง')
  if (!plainText(f.title)) e.push('ใส่ชื่อรายการ')
  if (f.tz.trim() && !TZ_RE.test(f.tz.trim())) e.push('เขตเวลาต้องเป็น +HH:MM')
  return e
})

function submit() {
  touched.value = true
  if (errors.value.length) return
  const out: DraftItem = {
    id: props.item?.id ?? newId(),
    time: f.time.trim(),
    title: f.title,
    body: f.body,
    zh: f.zh.split('\n').map((s) => s.trim()).filter(Boolean),
    tags: f.tags.map((t) => ({ kind: t.kind, text: t.text.trim() })).filter((t) => t.text),
    minor: f.minor,
  }
  if (f.tz.trim()) out.tz = f.tz.trim()
  emit('save', out)
}
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('close')">
    <form v-sheet role="dialog" aria-modal="true" :aria-label="item ? 'แก้ไขรายการ' : 'เพิ่มรายการ'"
          class="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 sm:rounded-3xl"
          style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @submit.prevent="submit" @keydown.esc="emit('close')">
      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-lg font-bold">{{ item ? 'แก้ไขรายการ' : 'เพิ่มรายการ' }}</h2>
        <button type="button" class="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="emit('close')"><X class="size-5" /></button>
      </div>

      <div class="space-y-3">
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="label" for="it-time">เวลา</label>
            <input id="it-time" v-model="f.time" class="field" maxlength="40" placeholder="09:30" autocomplete="off" />
          </div>
          <div>
            <label class="label" for="it-tz">เขตเวลา (ถ้าต่างจากวัน)</label>
            <input id="it-tz" v-model="f.tz" class="field" maxlength="6" placeholder="+07:00" inputmode="text" autocomplete="off" />
          </div>
        </div>

        <MarkupField id="it-title" v-model="f.title" label="ชื่อรายการ" :rows="2" :maxlength="500" :preview="false"
                     :chips="['bold', 'zh', 'chk', 'est']" placeholder="เช่น ตลาด" />
        <MarkupField id="it-body" v-model="f.body" label="รายละเอียด" :rows="5" placeholder="ขึ้นบรรทัดใหม่ด้วย - เพื่อทำเป็นข้อ ๆ" />

        <div>
          <label class="label" for="it-zh">ภาษาจีน (บรรทัดละ 1 คำ ใช้ค้นแผนที่/โชว์คนขับ)</label>
          <textarea id="it-zh" v-model="f.zh" rows="2" class="field" maxlength="1000" placeholder="栈桥" />
        </div>

        <div>
          <span class="label">ป้าย</span>
          <div class="space-y-2">
            <div v-for="t in f.tags" :key="t.key" class="flex items-center gap-2">
              <select v-model="t.kind" class="field !w-32 shrink-0" aria-label="ชนิดป้าย">
                <option v-for="k in TAG_KINDS" :key="k" :value="k">{{ KIND_LABEL[k] }}</option>
              </select>
              <input v-model="t.text" class="field min-w-0 flex-1" maxlength="60" placeholder="ข้อความป้าย" aria-label="ข้อความป้าย" />
              <button type="button" class="grid size-11 shrink-0 place-items-center rounded-xl text-brick hover:bg-black/5" aria-label="ลบป้าย" @click="removeTag(t.key)">
                <Trash2 class="size-5" />
              </button>
            </div>
            <button type="button" class="btn-ghost min-h-11 w-full" @click="addTag"><Plus class="size-4" /> เพิ่มป้าย</button>
          </div>
        </div>

        <label class="flex min-h-11 items-center gap-3 rounded-xl bg-white px-3 py-2.5 ring-1 ring-black/10">
          <input v-model="f.minor" type="checkbox" class="size-5 accent-[#1b4965]" />
          <span class="text-sm">รายการย่อย (แสดงแบบเล็ก)</span>
        </label>

        <ul v-if="touched && errors.length" class="list-disc pl-5 text-sm text-brick" role="alert">
          <li v-for="e in errors" :key="e">{{ e }}</li>
        </ul>
        <button class="btn-primary min-h-11 w-full !py-3 text-base">ตกลง</button>

        <template v-if="item">
          <button v-if="!confirmDelete" type="button" class="btn-ghost min-h-11 w-full !text-brick" @click="confirmDelete = true">ลบรายการนี้</button>
          <div v-else class="flex gap-2">
            <button type="button" class="btn-ghost min-h-11 flex-1" @click="confirmDelete = false">ไม่ลบ</button>
            <button type="button" class="btn-danger min-h-11 flex-1" @click="emit('delete')">ยืนยันลบ</button>
          </div>
        </template>
      </div>
    </form>
  </div>
</template>
