<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { onMounted, ref } from 'vue'
import { AlertTriangle } from 'lucide-vue-next'

/** Small bottom sheet asking yes/no before a destructive action (delete a day/item/card, leave with unsaved edits). */
withDefaults(defineProps<{
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  /** red confirm button (default) */
  danger?: boolean
}>(), { message: '', confirmLabel: 'ยืนยัน', cancelLabel: 'ยกเลิก', danger: true })
const emit = defineEmits<{ confirm: []; cancel: [] }>()

const cancelBtn = ref<HTMLButtonElement | null>(null)
// focus the safe choice first
onMounted(() => cancelBtn.value?.focus())
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('cancel')">
    <div class="w-full max-w-lg space-y-3 rounded-t-3xl bg-cream p-5 sm:rounded-3xl" v-sheet role="alertdialog" aria-modal="true" :aria-label="title"
         style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @keydown.esc="emit('cancel')">
      <h2 class="flex items-start gap-2 text-lg leading-snug font-bold">
        <AlertTriangle v-if="danger" class="mt-0.5 size-5 shrink-0 text-brick" /> {{ title }}
      </h2>
      <p v-if="message" class="text-sm text-mute">{{ message }}</p>
      <div class="flex gap-2 pt-1">
        <button ref="cancelBtn" type="button" class="btn-ghost min-h-11 flex-1" @click="emit('cancel')">{{ cancelLabel }}</button>
        <button type="button" class="min-h-11 flex-1" :class="danger ? 'btn-danger' : 'btn-primary'" @click="emit('confirm')">{{ confirmLabel }}</button>
      </div>
    </div>
  </div>
</template>
