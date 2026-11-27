<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { computed, ref } from 'vue'
import { Camera, Check, X } from 'lucide-vue-next'
import { compressImage } from '../lib/image'
import { repo } from '../lib/repo'
import { isDemo } from '../lib/supabase'
import { safePhotoSrc } from '../lib/guideDoc'
import { newId, type DraftPhoto } from '../lib/guideEdit'
import { bundledPhotos, uploadGuidePhoto } from '../lib/photoPick'

/**
 * Add / edit one day photo: upload from the device (shrunk, stored in clothes/guide/<tripId>/)
 * or pick one of the photos bundled with the trip (/trips/<slug>/...), plus a caption.
 * The draft only changes on "ตกลง"; a failed upload leaves it as it was. Removed photos are not deleted from storage.
 */
const props = defineProps<{
  tripId: string
  slug: string
  photo: DraftPhoto | null
  /** candidate bundled sources (hero, hotels, existing day photos); filtered to /trips/<slug>/ */
  bundled?: readonly (string | null | undefined)[]
}>()
const emit = defineEmits<{ save: [photo: DraftPhoto]; delete: []; close: [] }>()

const allowData = isDemo
const src = ref(props.photo?.src ?? '')
const caption = ref(props.photo?.caption ?? '')
const busy = ref(false)
const err = ref<string | null>(null)
const touched = ref(false)
const confirmDelete = ref(false)

const choices = computed(() => bundledPhotos(props.slug, props.bundled ?? []))
const safeSrc = computed(() => safePhotoSrc(src.value, { allowData }))

async function onFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  err.value = null
  busy.value = true
  try {
    src.value = await uploadGuidePhoto(props.tripId, file, {
      online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
      compress: (f) => compressImage(f),
      upload: (t, b, p) => repo.uploadPhoto(t, b, p),
      allowData,
    })
  } catch (e) {
    err.value = e instanceof Error ? e.message : 'อัปโหลดรูปไม่สำเร็จ'
  } finally {
    busy.value = false
  }
}

const errors = computed(() => {
  const e: string[] = []
  if (!safeSrc.value) e.push('เลือกรูปก่อน')
  if (caption.value.length > 300) e.push('คำบรรยายยาวเกินไป')
  return e
})

function submit() {
  touched.value = true
  if (errors.value.length || busy.value || !safeSrc.value) return
  emit('save', { id: props.photo?.id ?? newId(), src: safeSrc.value, caption: caption.value.trim() })
}
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('close')">
    <form v-sheet role="dialog" aria-modal="true" :aria-label="photo ? 'แก้ไขรูป' : 'เพิ่มรูป'"
          class="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 sm:rounded-3xl"
          style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @submit.prevent="submit" @keydown.esc="emit('close')">
      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-lg font-bold">{{ photo ? 'แก้ไขรูป' : 'เพิ่มรูป' }}</h2>
        <button type="button" class="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="emit('close')"><X class="size-5" /></button>
      </div>

      <div class="space-y-3">
        <div class="aspect-[4/3] w-full overflow-hidden rounded-2xl bg-sand ring-1 ring-black/10">
          <img v-if="safeSrc" :src="safeSrc" alt="" class="size-full object-cover" />
          <div v-else class="grid size-full place-items-center text-sm text-mute">ยังไม่ได้เลือกรูป</div>
        </div>

        <label class="btn-ghost min-h-11 w-full cursor-pointer" :class="busy ? 'pointer-events-none opacity-50' : ''">
          <Camera class="size-5" /> {{ busy ? 'กำลังย่อและอัปโหลด…' : 'เลือกรูปจากเครื่อง' }}
          <input type="file" accept="image/*" class="sr-only" :disabled="busy" @change="onFile" />
        </label>
        <p v-if="err" class="text-sm text-brick" role="alert">{{ err }}</p>

        <div v-if="choices.length">
          <span class="label">รูปในทริป</span>
          <div class="grid grid-cols-3 gap-2">
            <button v-for="c in choices" :key="c" type="button" class="relative aspect-square overflow-hidden rounded-xl ring-2"
                    :class="c === safeSrc ? 'ring-sea' : 'ring-transparent'" :aria-pressed="c === safeSrc" :aria-label="`เลือกรูป ${c.split('/').pop()}`"
                    @click="src = c; err = null">
              <img :src="c" alt="" class="size-full object-cover" loading="lazy" />
              <span v-if="c === safeSrc" class="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-sea text-white"><Check class="size-4" /></span>
            </button>
          </div>
        </div>

        <div>
          <label class="label" for="ph-cap">คำบรรยาย</label>
          <input id="ph-cap" v-model="caption" class="field" maxlength="300" placeholder="ไม่ใส่ก็ได้" />
        </div>

        <ul v-if="touched && errors.length" class="list-disc pl-5 text-sm text-brick" role="alert">
          <li v-for="e in errors" :key="e">{{ e }}</li>
        </ul>
        <button class="btn-primary min-h-11 w-full !py-3 text-base" :disabled="busy">ตกลง</button>

        <template v-if="photo">
          <button v-if="!confirmDelete" type="button" class="btn-ghost min-h-11 w-full !text-brick" @click="confirmDelete = true">เอารูปนี้ออกจากวัน</button>
          <div v-else class="flex gap-2">
            <button type="button" class="btn-ghost min-h-11 flex-1" @click="confirmDelete = false">ไม่เอาออก</button>
            <button type="button" class="btn-danger min-h-11 flex-1" @click="emit('delete')">ยืนยัน</button>
          </div>
        </template>
      </div>
    </form>
  </div>
</template>
