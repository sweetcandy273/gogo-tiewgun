<script setup lang="ts">
import { vSheet } from '../lib/sheetFocus'
import { computed, onMounted, ref } from 'vue'
import { Lock, X } from 'lucide-vue-next'
import { showToast } from '../lib/copy'
import { useVaultToken } from '../lib/useVaultToken'
import { CODE_RE } from '../lib/vault'

/** Bottom sheet asking for the 6-digit vault code (same flow and messages as BookingsView). */
const props = withDefaults(defineProps<{ slug: string; title?: string; hint?: string }>(), {
  title: 'ใส่รหัส 6 หลัก',
  hint: 'เครื่องนี้จะจำไว้ 1 ปี',
})
const emit = defineEmits<{ unlocked: [token: string]; close: [] }>()

const vault = useVaultToken(props.slug)
const { message, unlocking } = vault
const code = ref('')
const input = ref<HTMLInputElement | null>(null)
const codeOk = computed(() => CODE_RE.test(code.value))

async function submit() {
  if (!codeOk.value || unlocking.value) return
  const fail = await vault.unlock(code.value)
  code.value = ''
  if (fail || !vault.token.value) { input.value?.focus(); return }
  if (!vault.remembered.value) showToast('จำเครื่องไม่ได้ ต้องใส่รหัสทุกครั้ง')
  emit('unlocked', vault.token.value)
}

onMounted(() => input.value?.focus())
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="emit('close')">
    <form v-sheet class="w-full max-w-lg space-y-3 rounded-t-3xl bg-cream p-5 sm:rounded-3xl" role="dialog" aria-modal="true" :aria-label="title"
          style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @submit.prevent="submit" @keydown.esc="emit('close')">
      <div class="flex items-center justify-between">
        <h2 class="flex items-center gap-2 text-lg font-bold"><Lock class="size-5 text-navy" /> {{ title }}</h2>
        <button type="button" class="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="emit('close')"><X class="size-5" /></button>
      </div>
      <input ref="input" v-model="code" class="field text-center !text-2xl tracking-[0.3em]" type="password" inputmode="numeric" pattern="[0-9]*"
             maxlength="6" autocomplete="off" placeholder="••••••" aria-label="รหัส" />
      <p v-if="message" class="text-sm text-brick" role="alert">{{ message }}</p>
      <button class="btn-primary w-full !py-3 text-base" :disabled="!codeOk || unlocking">{{ unlocking ? 'กำลังตรวจ…' : 'ปลดล็อก' }}</button>
      <button type="button" class="btn-ghost w-full" @click="emit('close')">ยกเลิก</button>
      <p class="text-center text-xs text-mute">{{ hint }}</p>
    </form>
  </div>
</template>
