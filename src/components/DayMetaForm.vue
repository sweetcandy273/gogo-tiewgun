<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { computed, reactive, ref } from 'vue'
import { Check, X } from 'lucide-vue-next'
import { validateDoc } from '../lib/guideDoc'
import type { DraftDay } from '../lib/guideEdit'
import { accentOptions, tzOptions } from '../lib/editNav'

/**
 * Day header fields (label, title, transport, accent, city, date, tz). Items/cards/photos are passed through untouched.
 * `isNew` only changes the wording; the parent appends a new day on save.
 */
const props = defineProps<{ day: DraftDay; isNew?: boolean; usedAccents?: readonly string[] }>()
const emit = defineEmits<{ save: [day: DraftDay]; close: [] }>()

const f = reactive({
  label: props.day.label,
  title: props.day.title,
  transport: props.day.transport,
  accent: props.day.accent,
  city: props.day.city ?? '',
  date: props.day.date ?? '',
  tz: props.day.tz ?? '',
})
const touched = ref(false)
const accents = computed(() => accentOptions(props.usedAccents ?? [], props.day.accent))
const tzs = computed(() => tzOptions(props.day.tz))

function result(): DraftDay {
  const d: DraftDay = {
    ...props.day,
    label: f.label.trim(),
    title: f.title.trim(),
    transport: f.transport.trim(),
    accent: f.accent,
  }
  delete d.city; delete d.date; delete d.tz
  if (f.city.trim()) d.city = f.city.trim()
  if (f.date) d.date = f.date
  if (f.tz) d.tz = f.tz
  return d
}

// same rules (and Thai messages) as the save check, run on this day alone
const errors = computed(() => {
  const d = result()
  return validateDoc({ days: [{ ...d, items: [], cards: [], photos: [] }], phrases: [] }).map((e) => e.msg)
})

function submit() {
  touched.value = true
  if (errors.value.length) return
  emit('save', result())
}
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('close')">
    <form v-sheet role="dialog" aria-modal="true" :aria-label="isNew ? 'เพิ่มวัน' : 'แก้ไขหัววัน'"
          class="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 sm:rounded-3xl"
          style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @submit.prevent="submit" @keydown.esc="emit('close')">
      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-lg font-bold">{{ isNew ? 'เพิ่มวัน' : 'แก้ไขหัววัน' }}</h2>
        <button type="button" class="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="emit('close')"><X class="size-5" /></button>
      </div>

      <div class="space-y-3">
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
          <div>
            <label class="label" for="dm-label">ชื่อวัน</label>
            <input id="dm-label" v-model="f.label" class="field" maxlength="40" placeholder="DAY 1" />
          </div>
          <div>
            <label class="label" for="dm-city">เมือง (Amap)</label>
            <input id="dm-city" v-model="f.city" class="field" maxlength="40" placeholder="青岛" />
          </div>
        </div>
        <div>
          <label class="label" for="dm-title">หัวข้อวัน</label>
          <input id="dm-title" v-model="f.title" class="field" maxlength="200" placeholder="เช่น เมืองเก่า + ชายหาด" />
        </div>
        <div>
          <label class="label" for="dm-transport">การเดินทาง / ที่พัก</label>
          <input id="dm-transport" v-model="f.transport" class="field" maxlength="300" placeholder="เช่น รถไฟฟ้าสาย 3 · ค้าง Hostel" />
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="label" for="dm-date">วันที่</label>
            <input id="dm-date" v-model="f.date" type="date" class="field min-h-11" />
          </div>
          <div>
            <label class="label" for="dm-tz">เขตเวลา</label>
            <select id="dm-tz" v-model="f.tz" class="field min-h-11">
              <option value="">ไม่ระบุ (+08:00)</option>
              <option v-for="z in tzs" :key="z" :value="z">{{ z }}{{ z === '+07:00' ? ' ไทย' : z === '+08:00' ? ' จีน' : '' }}</option>
            </select>
          </div>
        </div>
        <div>
          <span class="label">สีของวัน</span>
          <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="สีของวัน">
            <button v-for="c in accents" :key="c" type="button" role="radio" :aria-checked="f.accent === c" :aria-label="`สี ${c}`"
                    class="grid size-11 place-items-center rounded-full ring-2 ring-offset-2 ring-offset-cream"
                    :class="f.accent === c ? 'ring-ink' : 'ring-transparent'" :style="{ background: c }" @click="f.accent = c">
              <Check v-if="f.accent === c" class="size-5 text-white" />
            </button>
          </div>
        </div>

        <ul v-if="touched && errors.length" class="list-disc pl-5 text-sm text-brick" role="alert">
          <li v-for="e in errors" :key="e">{{ e }}</li>
        </ul>
        <button class="btn-primary min-h-11 w-full !py-3 text-base">{{ isNew ? 'เพิ่มวัน' : 'ตกลง' }}</button>
      </div>
    </form>
  </div>
</template>
