<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowDown, ArrowUp, ChevronLeft, Grid3x3, Lock, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import ConfirmSheet from '../../components/ConfirmSheet.vue'
import GuideHistorySheet from '../../components/GuideHistorySheet.vue'
import GuideSaveBar from '../../components/GuideSaveBar.vue'
import PageHeader from '../../components/PageHeader.vue'
import PhraseSectionForm from '../../components/PhraseSectionForm.vue'
import UndoSnackbar from '../../components/UndoSnackbar.vue'
import VaultUnlockSheet from '../../components/VaultUnlockSheet.vue'
import { move, upsert, type DraftSection } from '../../lib/guideEdit'
import { useTripEditor } from '../../lib/useTripEditor'

/** /t/:slug/edit/phrases — phrase sections (add / edit / delete / reorder) with their phrases (edited in PhraseSectionForm). */
const {
  base, slug, editor, canEdit, hasGuide, errors, unlockOpen, historyOpen, restoring, leaving,
  save, reload, copyDraft, restore, jump, onUnlocked, answerLeave, undo,
} = useTripEditor()
const { draft, dirty } = editor

const form = ref<{ section: DraftSection | null } | null>(null)
const removing = ref<DraftSection | null>(null)

function moveSection(i: number, dir: -1 | 1) {
  editor.update((d) => ({ ...d, phrases: move(d.phrases, i, dir) }))
}
function saveSection(s: DraftSection) {
  editor.update((d) => ({ ...d, phrases: upsert(d.phrases, s) }))
  form.value = null
}
function removeSection(id: string) {
  undo.remove({ kind: 'section', id }, 'หมวด')
}
function formDelete() {
  const s = form.value?.section
  if (s) removeSection(s.id)
  form.value = null
}
function confirmRemove() {
  const s = removing.value
  removing.value = null
  if (s) removeSection(s.id)
}

const btn = 'grid size-11 shrink-0 place-items-center rounded-full text-navy disabled:opacity-30'
</script>

<template>
  <PageHeader kicker="EDIT · WORDS" title="แก้ไขคำศัพท์" accent="#B5533C">
    <RouterLink :to="`${base}/edit`" class="btn-ghost mt-3 min-h-11 !py-1.5 text-sm"><ChevronLeft class="size-4" /> กลับไปแผน</RouterLink>
  </PageHeader>

  <p v-if="!hasGuide" class="py-16 text-center text-sm text-mute">ทริปนี้ยังไม่มีแผน</p>
  <div v-else class="space-y-4 px-4">
    <section v-if="!canEdit" class="card flex items-center gap-3">
      <Lock class="size-6 shrink-0 text-navy" />
      <p class="flex-1 text-sm">ต้องใส่รหัส 6 หลักก่อนแก้คำศัพท์ (ดูได้อย่างเดียว)</p>
      <button type="button" class="btn-primary min-h-11 shrink-0" @click="unlockOpen = true">ใส่รหัส</button>
    </section>

    <p v-if="!draft.phrases.length" class="card text-center text-sm text-mute">ยังไม่มีหมวดคำศัพท์</p>
    <ol class="space-y-3">
      <li v-for="(s, i) in draft.phrases" :key="s.id" class="card !p-0">
        <button type="button" class="block w-full p-3 text-left disabled:cursor-default" :disabled="!canEdit" @click="form = { section: s }">
          <span class="flex items-center gap-1.5 font-bold text-brick">
            <span class="min-w-0 truncate">{{ s.section || '(ไม่มีชื่อหมวด)' }}</span>
            <Grid3x3 v-if="s.grid" class="size-4 shrink-0 text-mute" aria-label="แบบช่อง" />
            <span class="ml-auto shrink-0 text-xs font-normal text-mute">{{ s.items.length }} คำ</span>
          </span>
          <span v-if="s.note" class="mt-0.5 block truncate text-xs text-mute">{{ s.note }}</span>
          <span class="mt-1.5 flex flex-wrap gap-1">
            <span v-for="p in s.items.slice(0, 8)" :key="p.id" class="rounded-md bg-sand px-1.5 py-0.5 text-xs">
              {{ p.meaning }} <b class="text-navy">{{ p.zh }}</b>
            </span>
            <span v-if="s.items.length > 8" class="px-1 text-xs text-mute">+{{ s.items.length - 8 }}</span>
          </span>
        </button>
        <div v-if="canEdit" class="flex items-center justify-end gap-1 border-t border-black/5 px-2 py-1">
          <button type="button" :class="btn" :disabled="i === 0" :aria-label="`เลื่อนหมวด ${s.section} ขึ้น`" @click="moveSection(i, -1)"><ArrowUp class="size-5" /></button>
          <button type="button" :class="btn" :disabled="i === draft.phrases.length - 1" :aria-label="`เลื่อนหมวด ${s.section} ลง`" @click="moveSection(i, 1)"><ArrowDown class="size-5" /></button>
          <button type="button" :class="btn" :aria-label="`แก้หมวด ${s.section}`" @click="form = { section: s }"><Pencil class="size-5" /></button>
          <button type="button" :class="[btn, '!text-brick']" :aria-label="`ลบหมวด ${s.section}`" @click="removing = s"><Trash2 class="size-5" /></button>
        </div>
      </li>
    </ol>
    <button v-if="canEdit" type="button" class="btn-ghost min-h-11 w-full" @click="form = { section: null }"><Plus class="size-5" /> เพิ่มหมวด</button>

    <GuideSaveBar v-if="canEdit || dirty" :dirty="dirty" :saving="editor.saving.value" :bytes="editor.bytes.value" :errors="errors"
                  :error="editor.error.value" :conflict="editor.conflict.value" :saved-version="editor.savedVersion.value"
                  :needs-unlock="editor.needsUnlock.value" :sql-missing="editor.sqlMissing.value" :dropped="editor.dropped.value" :draft-stored="editor.draftStored.value"
                  @save="save" @reload="reload" @copy="copyDraft" @unlock="unlockOpen = true" @history="historyOpen = true" @jump="jump" />
  </div>

  <PhraseSectionForm v-if="form" :section="form.section" @save="saveSection" @delete="formDelete" @close="form = null" />
  <ConfirmSheet v-if="removing" :title="`ลบหมวด “${removing.section || 'นี้'}”${removing.items.length ? ` (มี ${removing.items.length} คำ)` : ''}?`"
                message="กดบันทึกก่อนถึงจะมีผล" confirm-label="ลบหมวด" @confirm="confirmRemove" @cancel="removing = null" />
  <UndoSnackbar :visible="undo.visible.value" :label="undo.label.value" @undo="undo.undo()" />
  <ConfirmSheet v-if="leaving" title="ทิ้งการแก้ไข?" message="ยังไม่ได้บันทึก ถ้าออกตอนนี้การแก้ไขจะหายไป" confirm-label="ทิ้งแล้วออก" cancel-label="อยู่ต่อ"
                @confirm="answerLeave(true)" @cancel="answerLeave(false)" />
  <GuideHistorySheet v-if="historyOpen" :load="editor.history" :current="editor.baseVersion.value" :dirty="dirty" :busy="restoring"
                     @restore="restore" @unlock="historyOpen = false; unlockOpen = true" @close="historyOpen = false" />
  <VaultUnlockSheet v-if="unlockOpen" :slug="slug" title="ใส่รหัสเพื่อแก้แผน" @unlocked="onUnlocked" @close="unlockOpen = false" />
</template>
