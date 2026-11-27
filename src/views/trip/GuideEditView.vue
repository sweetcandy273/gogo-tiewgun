<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ArrowDown, ArrowUp, ChevronRight, Eye, Languages, Lock, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import ConfirmSheet from '../../components/ConfirmSheet.vue'
import DayMetaForm from '../../components/DayMetaForm.vue'
import GuideHistorySheet from '../../components/GuideHistorySheet.vue'
import GuideSaveBar from '../../components/GuideSaveBar.vue'
import PageHeader from '../../components/PageHeader.vue'
import UndoSnackbar from '../../components/UndoSnackbar.vue'
import VaultUnlockSheet from '../../components/VaultUnlockSheet.vue'
import { showToast } from '../../lib/copy'
import { dayName, parseDayIndex } from '../../lib/editNav'
import { addDay, move, upsert, type DraftDay } from '../../lib/guideEdit'
import { useTripEditor } from '../../lib/useTripEditor'

/** /t/:slug/edit — list of days (add / reorder / header / delete) and the way into the phrases editor. */
const route = useRoute()
const router = useRouter()
const {
  ctx, base, slug, editor, canEdit, hasGuide, errors, unlockOpen, historyOpen, restoring, leaving,
  save, reload, copyDraft, restore, jump, onUnlocked, answerLeave, undo,
} = useTripEditor()
const { draft, dirty } = editor

const days = computed(() => draft.value.days)
const usedAccents = computed(() => days.value.map((d) => d.accent))
const phraseCount = computed(() => draft.value.phrases.reduce((n, s) => n + s.items.length, 0))
const sqlError = computed(() => ctx.meta.value.error)

const meta = ref<{ day: DraftDay; isNew: boolean } | null>(null)
const removing = ref<DraftDay | null>(null)
const discarding = ref(false)
const highlight = ref<number | null>(null)

function moveDay(i: number, dir: -1 | 1) {
  editor.update((d) => ({ ...d, days: move(d.days, i, dir) }))
}
function openAdd() {
  const next = addDay(draft.value)
  meta.value = { day: next.days[next.days.length - 1], isNew: true }
}
function saveMeta(day: DraftDay) {
  const isNew = meta.value?.isNew
  editor.update((d) => ({ ...d, days: upsert(d.days, day) }))
  meta.value = null
  if (isNew) void router.push(`${base}/edit/day/${day.id}`)
}
function confirmRemove() {
  const d = removing.value
  removing.value = null
  if (!d) return
  undo.remove({ kind: 'day', id: d.id }, d.label || 'วัน')
}
function confirmDiscard() {
  discarding.value = false
  editor.discard()
  showToast('ทิ้งร่างแล้ว')
}

// entry from DayView: /edit?day=n. A clean draft is in stored order, so open that day; otherwise point at the row.
onMounted(async () => {
  const n = parseDayIndex(route.query.day, days.value.length)
  if (n === null) return
  if (!dirty.value) { await router.replace(`${base}/edit/day/${days.value[n].id}`); return }
  highlight.value = n
  await nextTick()
  document.getElementById(`day-row-${n}`)?.scrollIntoView({ block: 'center' })
})
</script>

<template>
  <PageHeader kicker="EDIT" title="แก้ไขแผน" :sub="`แผนรายวันและคำศัพท์ · ${editor.baseVersion.value ? `v${editor.baseVersion.value}` : 'ยังไม่เคยบันทึกขึ้นเซิร์ฟเวอร์'}`">
    <RouterLink :to="base" class="btn-ghost mt-3 min-h-11 !py-1.5 text-sm"><Eye class="size-4" /> ดูแผน</RouterLink>
  </PageHeader>

  <p v-if="!hasGuide" class="py-16 text-center text-sm text-mute">ทริปนี้ยังไม่มีแผนรายวัน</p>
  <div v-else class="space-y-4 px-4">
    <p v-if="sqlError" class="rounded-xl bg-rose-100 px-3 py-2 text-sm text-rose-800" role="alert">{{ sqlError }}</p>

    <div v-if="editor.resumed.value && dirty" class="flex items-center gap-2 rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">
      <span class="flex-1">ทำต่อจากร่างที่ค้างไว้ในเครื่องนี้</span>
      <button v-if="canEdit" type="button" class="min-h-11 px-2 font-semibold underline" @click="discarding = true">ทิ้งร่าง</button>
    </div>

    <section v-if="!canEdit" class="card flex items-center gap-3">
      <Lock class="size-6 shrink-0 text-navy" />
      <p class="flex-1 text-sm">ต้องใส่รหัส 6 หลักก่อนแก้แผน (ดูได้อย่างเดียว)</p>
      <button type="button" class="btn-primary min-h-11 shrink-0" @click="unlockOpen = true">ใส่รหัส</button>
    </section>

    <section>
      <h2 class="mb-2 text-lg font-bold">แผนรายวัน <span class="text-sm font-normal text-mute">({{ days.length }} วัน)</span></h2>
      <p v-if="!days.length" class="card text-center text-sm text-mute">ยังไม่มีวัน</p>
      <ol class="space-y-2">
        <li v-for="(d, i) in days" :id="`day-row-${i}`" :key="d.id" class="card !p-0" :class="highlight === i ? 'ring-2 ring-sea' : ''">
          <RouterLink :to="`${base}/edit/day/${d.id}`" class="flex min-h-14 items-center gap-3 p-3 active:opacity-70">
            <span class="grid size-12 shrink-0 place-items-center rounded-xl px-0.5 text-center text-[0.65rem] leading-tight font-bold text-white"
                  :style="{ background: d.accent }">{{ dayName(d, i).replace('DAY ', 'วัน ') }}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold" :class="d.title ? '' : 'text-brick'">{{ d.title || 'ยังไม่มีหัวข้อ' }}</span>
              <span class="block truncate text-xs text-mute">{{ d.items.length }} รายการ · {{ d.date ?? 'ไม่ระบุวันที่' }}{{ d.transport ? ` · ${d.transport}` : '' }}</span>
            </span>
            <ChevronRight class="size-5 shrink-0 text-mute" />
          </RouterLink>
          <div v-if="canEdit" class="flex items-center justify-end gap-1 border-t border-black/5 px-2 py-1">
            <button type="button" class="grid size-11 place-items-center rounded-full text-navy disabled:opacity-30" :disabled="i === 0"
                    :aria-label="`เลื่อน ${dayName(d, i)} ขึ้น`" @click="moveDay(i, -1)"><ArrowUp class="size-5" /></button>
            <button type="button" class="grid size-11 place-items-center rounded-full text-navy disabled:opacity-30" :disabled="i === days.length - 1"
                    :aria-label="`เลื่อน ${dayName(d, i)} ลง`" @click="moveDay(i, 1)"><ArrowDown class="size-5" /></button>
            <button type="button" class="grid size-11 place-items-center rounded-full text-navy" :aria-label="`แก้หัว ${dayName(d, i)}`"
                    @click="meta = { day: d, isNew: false }"><Pencil class="size-5" /></button>
            <button type="button" class="grid size-11 place-items-center rounded-full text-brick" :aria-label="`ลบ ${dayName(d, i)}`"
                    @click="removing = d"><Trash2 class="size-5" /></button>
          </div>
        </li>
      </ol>
      <button v-if="canEdit" type="button" class="btn-ghost mt-2 min-h-11 w-full" @click="openAdd"><Plus class="size-5" /> เพิ่มวัน</button>
    </section>

    <section>
      <h2 class="mb-2 text-lg font-bold">คำศัพท์</h2>
      <RouterLink :to="`${base}/edit/phrases`" class="card flex min-h-14 items-center gap-3 !p-3 active:opacity-70">
        <Languages class="size-6 shrink-0 text-brick" />
        <span class="min-w-0 flex-1">
          <span class="block font-semibold">แก้หมวดและคำศัพท์</span>
          <span class="block text-xs text-mute">{{ draft.phrases.length }} หมวด · {{ phraseCount }} คำ</span>
        </span>
        <ChevronRight class="size-5 shrink-0 text-mute" />
      </RouterLink>
    </section>

    <GuideSaveBar v-if="canEdit || dirty" :dirty="dirty" :saving="editor.saving.value" :bytes="editor.bytes.value" :errors="errors"
                  :error="editor.error.value" :conflict="editor.conflict.value" :saved-version="editor.savedVersion.value"
                  :needs-unlock="editor.needsUnlock.value" :sql-missing="editor.sqlMissing.value" :dropped="editor.dropped.value" :draft-stored="editor.draftStored.value"
                  @save="save" @reload="reload" @copy="copyDraft" @unlock="unlockOpen = true" @history="historyOpen = true" @jump="jump" />
  </div>

  <DayMetaForm v-if="meta" :day="meta.day" :is-new="meta.isNew" :used-accents="usedAccents" @save="saveMeta" @close="meta = null" />
  <ConfirmSheet v-if="removing" :title="`ลบ ${removing.label || 'วันนี้'}${removing.items.length ? ` (มี ${removing.items.length} รายการ)` : ''}?`"
                message="รายการ การ์ด และรูปของวันนี้จะหายไปด้วย (กดบันทึกก่อนถึงจะมีผล)" confirm-label="ลบวัน"
                @confirm="confirmRemove" @cancel="removing = null" />
  <ConfirmSheet v-if="discarding" title="ทิ้งร่างที่ค้างไว้?" message="กลับไปใช้แผนที่บันทึกล่าสุด" confirm-label="ทิ้งร่าง"
                @confirm="confirmDiscard" @cancel="discarding = false" />
  <UndoSnackbar :visible="undo.visible.value" :label="undo.label.value" @undo="undo.undo()" />
  <ConfirmSheet v-if="leaving" title="ทิ้งการแก้ไข?" message="ยังไม่ได้บันทึก ถ้าออกตอนนี้การแก้ไขจะหายไป" confirm-label="ทิ้งแล้วออก" cancel-label="อยู่ต่อ"
                @confirm="answerLeave(true)" @cancel="answerLeave(false)" />
  <GuideHistorySheet v-if="historyOpen" :load="editor.history" :current="editor.baseVersion.value" :dirty="dirty" :busy="restoring"
                     @restore="restore" @unlock="historyOpen = false; unlockOpen = true" @close="historyOpen = false" />
  <VaultUnlockSheet v-if="unlockOpen" :slug="slug" title="ใส่รหัสเพื่อแก้แผน" @unlocked="onUnlocked" @close="unlockOpen = false" />
</template>
