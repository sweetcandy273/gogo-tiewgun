<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { fromMarkup, toMarkup } from '../lib/richText'
import { insertAtCursor, type MarkupKind } from '../lib/markupInsert'

/**
 * Edits one rich-text field (item title/body, card body). v-model is the stored, sanitized HTML;
 * the person types the phone-friendly markup (see lib/richText.ts) and every change is emitted as fromMarkup(text).
 */
const props = withDefaults(defineProps<{
  modelValue: string
  id?: string
  label?: string
  rows?: number
  placeholder?: string
  maxlength?: number
  /** show the rendered preview under the textarea */
  preview?: boolean
  /** which chips to show (default all) */
  chips?: MarkupKind[]
}>(), { rows: 4, preview: true, maxlength: 4000 })
const emit = defineEmits<{ 'update:modelValue': [html: string] }>()

const CHIP_LABEL: Record<MarkupKind, string> = {
  bold: 'B', zh: '中', list: '• รายการ', chk: 'ต้องเช็ก', est: 'ประมาณ', ok: 'ยืนยัน', nav: 'นำทาง', mono: '123',
}
const ALL: MarkupKind[] = ['bold', 'zh', 'list', 'chk', 'est', 'ok', 'nav', 'mono']
const shown = computed(() => props.chips ?? ALL)

const ta = ref<HTMLTextAreaElement | null>(null)
const text = ref(toMarkup(props.modelValue))
// the HTML this field last emitted; an outside change re-loads the text, our own echo does not (keeps the cursor)
let lastEmitted = props.modelValue
watch(() => props.modelValue, (v) => {
  if (v !== lastEmitted) { text.value = toMarkup(v); lastEmitted = v }
})

const html = computed(() => fromMarkup(text.value))
function push(v: string) {
  text.value = v
  lastEmitted = fromMarkup(v)
  emit('update:modelValue', lastEmitted)
}
function onInput(ev: Event) { push((ev.target as HTMLTextAreaElement).value) }

async function chip(kind: MarkupKind) {
  const el = ta.value
  const r = insertAtCursor(text.value, el?.selectionStart ?? text.value.length, el?.selectionEnd ?? text.value.length, kind)
  push(r.text)
  await nextTick()
  if (el) { el.focus(); el.setSelectionRange(r.cursor, r.cursor) }
}
</script>

<template>
  <div>
    <label v-if="label" class="label" :for="id">{{ label }}</label>
    <div class="mb-1.5 flex flex-wrap gap-1.5" role="toolbar" :aria-label="label ? `จัดรูปแบบ ${label}` : 'จัดรูปแบบ'">
      <!-- pointerdown.prevent keeps the textarea focused (and its selection) while a chip is tapped -->
      <button v-for="k in shown" :key="k" type="button"
              class="min-h-11 min-w-11 rounded-xl bg-white px-3 text-sm ring-1 ring-black/10 active:bg-sand"
              :class="k === 'bold' ? 'font-bold' : ''" @pointerdown.prevent @click="chip(k)">
        {{ CHIP_LABEL[k] }}
      </button>
    </div>
    <textarea :id="id" ref="ta" :value="text" :rows="rows" :maxlength="maxlength" :placeholder="placeholder"
              class="field font-[inherit]" @input="onInput" />
    <!-- v-html is safe: fromMarkup output is sanitizeRich output (allow-listed tags only) -->
    <div v-if="preview && html" class="rich mt-1.5 rounded-xl bg-white/70 px-3 py-2 text-sm ring-1 ring-black/5" aria-label="ตัวอย่าง" v-html="html" />
  </div>
</template>
