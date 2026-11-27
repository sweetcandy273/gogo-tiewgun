<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { computed, nextTick, reactive, ref } from 'vue'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-vue-next'
import { move, newId, type DraftPhrase, type DraftSection } from '../lib/guideEdit'

/**
 * Add / edit one phrase section: name, grid (compact tiles), note, and its phrase rows
 * (meaning, zh, pinyin, read; add / remove / reorder). Rows left completely empty are dropped on save.
 */
const props = defineProps<{ section: DraftSection | null }>()
const emit = defineEmits<{ save: [section: DraftSection]; delete: []; close: [] }>()

const f = reactive({
  section: props.section?.section ?? '',
  grid: props.section?.grid ?? false,
  note: props.section?.note ?? '',
  items: (props.section?.items ?? []).map((p) => ({ ...p })) as DraftPhrase[],
})
if (!f.items.length) f.items.push(blank())
const touched = ref(false)
const confirmDelete = ref(false)

function blank(): DraftPhrase {
  return { id: newId(), meaning: '', zh: '', pinyin: '', read: '' }
}
const isEmpty = (p: DraftPhrase) => !p.meaning.trim() && !p.zh.trim() && !p.pinyin.trim() && !p.read.trim()

async function addRow() {
  const p = blank()
  f.items.push(p)
  await nextTick()
  document.getElementById(`ph-m-${p.id}`)?.focus()
}
function moveRow(i: number, dir: -1 | 1) {
  f.items = move(f.items, i, dir)
}
function removeRow(id: string) {
  f.items = f.items.filter((p) => p.id !== id)
}

const errors = computed(() => {
  const e: string[] = []
  if (!f.section.trim()) e.push('ใส่ชื่อหมวด')
  f.items.forEach((p, i) => {
    if (isEmpty(p)) return
    if (!p.meaning.trim()) e.push(`คำที่ ${i + 1}: ใส่ความหมาย`)
    if (!p.zh.trim()) e.push(`คำที่ ${i + 1}: ใส่ภาษาจีน`)
  })
  return e
})

function submit() {
  touched.value = true
  if (errors.value.length) return
  const s: DraftSection = {
    id: props.section?.id ?? newId(),
    section: f.section.trim(),
    items: f.items.filter((p) => !isEmpty(p)).map((p) => ({
      id: p.id, meaning: p.meaning.trim(), zh: p.zh.trim(), pinyin: p.pinyin.trim(), read: p.read.trim(),
    })),
  }
  if (f.grid) s.grid = true
  if (f.note.trim()) s.note = f.note.trim()
  emit('save', s)
}

const rowBtn = 'grid size-11 place-items-center rounded-full text-navy disabled:opacity-30'
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('close')">
    <form v-sheet role="dialog" aria-modal="true" :aria-label="section ? 'แก้ไขหมวดคำศัพท์' : 'เพิ่มหมวดคำศัพท์'"
          class="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 sm:rounded-3xl"
          style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @submit.prevent="submit" @keydown.esc="emit('close')">
      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-lg font-bold">{{ section ? 'แก้ไขหมวดคำศัพท์' : 'เพิ่มหมวดคำศัพท์' }}</h2>
        <button type="button" class="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="emit('close')"><X class="size-5" /></button>
      </div>

      <div class="space-y-3">
        <div>
          <label class="label" for="ps-name">ชื่อหมวด</label>
          <input id="ps-name" v-model="f.section" class="field" maxlength="100" placeholder="เช่น จ่ายเงิน" />
        </div>
        <label class="flex min-h-11 items-center gap-3 text-sm">
          <input v-model="f.grid" type="checkbox" class="size-5 accent-navy" />
          แสดงเป็นช่องเล็ก 3 คอลัมน์ (เช่น ตัวเลข)
        </label>
        <div>
          <label class="label" for="ps-note">หมายเหตุใต้หัวข้อ</label>
          <textarea id="ps-note" v-model="f.note" rows="2" class="field" maxlength="500" placeholder="ไม่ใส่ก็ได้" />
        </div>

        <div>
          <span class="label">คำศัพท์ ({{ f.items.length }})</span>
          <ol class="space-y-2">
            <li v-for="(p, i) in f.items" :key="p.id" class="rounded-2xl bg-white p-3 ring-1 ring-black/5">
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="label" :for="`ph-m-${p.id}`">ความหมาย</label>
                  <input :id="`ph-m-${p.id}`" v-model="p.meaning" class="field !py-2" maxlength="200" placeholder="ขอบิล" />
                </div>
                <div>
                  <label class="label" :for="`ph-z-${p.id}`">ภาษาจีน</label>
                  <input :id="`ph-z-${p.id}`" v-model="p.zh" class="field !py-2" maxlength="200" lang="zh" placeholder="买单" />
                </div>
                <div>
                  <label class="label" :for="`ph-p-${p.id}`">พินอิน</label>
                  <input :id="`ph-p-${p.id}`" v-model="p.pinyin" class="field !py-2" maxlength="200" placeholder="mǎi dān" />
                </div>
                <div>
                  <label class="label" :for="`ph-r-${p.id}`">คำอ่าน</label>
                  <input :id="`ph-r-${p.id}`" v-model="p.read" class="field !py-2" maxlength="200" placeholder="หม่าย ตัน" />
                </div>
              </div>
              <div class="mt-1 flex items-center justify-end gap-1">
                <span class="mr-auto text-xs text-mute">คำที่ {{ i + 1 }}</span>
                <button type="button" :class="rowBtn" :disabled="i === 0" :aria-label="`เลื่อนคำที่ ${i + 1} ขึ้น`" @click="moveRow(i, -1)"><ArrowUp class="size-5" /></button>
                <button type="button" :class="rowBtn" :disabled="i === f.items.length - 1" :aria-label="`เลื่อนคำที่ ${i + 1} ลง`" @click="moveRow(i, 1)"><ArrowDown class="size-5" /></button>
                <button type="button" :class="[rowBtn, '!text-brick']" :aria-label="`ลบคำที่ ${i + 1}`" @click="removeRow(p.id)"><Trash2 class="size-5" /></button>
              </div>
            </li>
          </ol>
          <button type="button" class="btn-ghost mt-2 min-h-11 w-full" @click="addRow"><Plus class="size-5" /> เพิ่มคำ</button>
        </div>

        <ul v-if="touched && errors.length" class="list-disc pl-5 text-sm text-brick" role="alert">
          <li v-for="e in errors" :key="e">{{ e }}</li>
        </ul>
        <button class="btn-primary min-h-11 w-full !py-3 text-base">ตกลง</button>

        <template v-if="section">
          <button v-if="!confirmDelete" type="button" class="btn-ghost min-h-11 w-full !text-brick" @click="confirmDelete = true">ลบหมวดนี้</button>
          <div v-else class="flex gap-2">
            <button type="button" class="btn-ghost min-h-11 flex-1" @click="confirmDelete = false">ไม่ลบ</button>
            <button type="button" class="btn-danger min-h-11 flex-1" @click="emit('delete')">ยืนยันลบ</button>
          </div>
        </template>
      </div>
    </form>
  </div>
</template>
