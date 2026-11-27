<script setup lang="ts">
import { Undo2 } from 'lucide-vue-next'

/** "ลบแล้ว · เลิกทำ" after a delete in the plan editor. Pure view: the parent (useUndo) owns the 6 s timer. */
defineProps<{ visible: boolean; label?: string }>()
defineEmits<{ undo: [] }>()
</script>

<template>
  <Transition enter-from-class="opacity-0 translate-y-2" leave-to-class="opacity-0" enter-active-class="transition" leave-active-class="transition">
    <div v-if="visible" class="fixed inset-x-4 bottom-52 z-50 mx-auto flex max-w-sm items-center gap-2 rounded-xl bg-ink/95 py-1 pr-1 pl-4 text-sm text-white shadow-lg"
         role="status" aria-live="polite">
      <span class="min-w-0 flex-1 break-words">ลบ{{ label ? ` ${label}` : '' }}แล้ว</span>
      <button type="button" class="flex min-h-11 min-w-11 shrink-0 items-center gap-1.5 rounded-lg bg-sand px-3 font-bold text-navy active:opacity-70"
              @click="$emit('undo')"><Undo2 class="size-4" /> เลิกทำ</button>
    </div>
  </Transition>
</template>
