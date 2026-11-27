<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { computed, reactive, ref } from 'vue'
import { X } from 'lucide-vue-next'
import MarkupField from './MarkupField.vue'
import { newId, type DraftCard } from '../lib/guideEdit'
import { plainText } from '../lib/richText'

/** Add / edit one info card of a day (title plain text, body rich, zh lines). */
const props = defineProps<{ card: DraftCard | null }>()
const emit = defineEmits<{ save: [card: DraftCard]; delete: []; close: [] }>()

const f = reactive({
  title: props.card?.title ?? '',
  body: props.card?.body ?? '',
  zh: (props.card?.zh ?? []).join('\n'),
})
const touched = ref(false)
const confirmDelete = ref(false)

const errors = computed(() => {
  const e: string[] = []
  if (!f.title.trim() && !plainText(f.body)) e.push('ใส่หัวข้อหรือรายละเอียดการ์ด')
  return e
})

function submit() {
  touched.value = true
  if (errors.value.length) return
  emit('save', {
    id: props.card?.id ?? newId(),
    title: f.title.trim(),
    body: f.body,
    zh: f.zh.split('\n').map((s) => s.trim()).filter(Boolean),
  })
}
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('close')">
    <form v-sheet role="dialog" aria-modal="true" :aria-label="card ? 'แก้ไขการ์ด' : 'เพิ่มการ์ด'"
          class="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 sm:rounded-3xl"
          style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @submit.prevent="submit" @keydown.esc="emit('close')">
      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-lg font-bold">{{ card ? 'แก้ไขการ์ด' : 'เพิ่มการ์ด' }}</h2>
        <button type="button" class="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="emit('close')"><X class="size-5" /></button>
      </div>

      <div class="space-y-3">
        <div>
          <label class="label" for="cd-title">หัวข้อ</label>
          <input id="cd-title" v-model="f.title" class="field" maxlength="200" placeholder="เช่น เดินทางจากสนามบิน" />
        </div>
        <MarkupField id="cd-body" v-model="f.body" label="รายละเอียด" :rows="6" />
        <div>
          <label class="label" for="cd-zh">ภาษาจีน (บรรทัดละ 1 คำ)</label>
          <textarea id="cd-zh" v-model="f.zh" rows="2" class="field" maxlength="1000" />
        </div>

        <ul v-if="touched && errors.length" class="list-disc pl-5 text-sm text-brick" role="alert">
          <li v-for="e in errors" :key="e">{{ e }}</li>
        </ul>
        <button class="btn-primary min-h-11 w-full !py-3 text-base">ตกลง</button>

        <template v-if="card">
          <button v-if="!confirmDelete" type="button" class="btn-ghost min-h-11 w-full !text-brick" @click="confirmDelete = true">ลบการ์ดนี้</button>
          <div v-else class="flex gap-2">
            <button type="button" class="btn-ghost min-h-11 flex-1" @click="confirmDelete = false">ไม่ลบ</button>
            <button type="button" class="btn-danger min-h-11 flex-1" @click="emit('delete')">ยืนยันลบ</button>
          </div>
        </template>
      </div>
    </form>
  </div>
</template>
