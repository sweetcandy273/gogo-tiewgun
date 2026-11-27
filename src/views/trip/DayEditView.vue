<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { ArrowDown, ArrowUp, ChevronLeft, Ellipsis, ImagePlus, Lock, MoveRight, Pencil, Plus, Trash2, X } from 'lucide-vue-next'
import CardForm from '../../components/CardForm.vue'
import ConfirmSheet from '../../components/ConfirmSheet.vue'
import DayMetaForm from '../../components/DayMetaForm.vue'
import GuideHistorySheet from '../../components/GuideHistorySheet.vue'
import GuideSaveBar from '../../components/GuideSaveBar.vue'
import ItemForm from '../../components/ItemForm.vue'
import PageHeader from '../../components/PageHeader.vue'
import PhotoForm from '../../components/PhotoForm.vue'
import UndoSnackbar from '../../components/UndoSnackbar.vue'
import VaultUnlockSheet from '../../components/VaultUnlockSheet.vue'
import { showToast } from '../../lib/copy'
import { dayName } from '../../lib/editNav'
import {
  move, moveItemToDay, upsert,
  type DraftCard, type DraftDay, type DraftItem, type DraftPhoto,
} from '../../lib/guideEdit'
import { plainText } from '../../lib/richText'
import { vSheet } from '../../lib/sheetFocus'
import { useTripEditor } from '../../lib/useTripEditor'

/** /t/:slug/edit/day/:id — items, cards and photos of one draft day. Unknown id → back to /edit. */
const props = defineProps<{ id: string }>()
const router = useRouter()
const {
  ctx, base, slug, editor, canEdit, hasGuide, errors, unlockOpen, historyOpen, restoring, leaving,
  save, reload, copyDraft, restore, jump, onUnlocked, answerLeave, undo,
} = useTripEditor()
const { draft, dirty } = editor

const index = computed(() => draft.value.days.findIndex((d) => d.id === props.id))
const day = computed<DraftDay | undefined>(() => draft.value.days[index.value])
const otherDays = computed(() => draft.value.days.map((d, i) => ({ d, i })).filter((x) => x.d.id !== props.id))
const usedAccents = computed(() => draft.value.days.map((d) => d.accent))
// PhotoForm "รูปในทริป": hero, hotel photos and every photo already used in the plan
const bundled = computed(() => [
  ctx.guide.value?.hero.src,
  ...(ctx.guide.value?.hotels.map((h) => h.photo) ?? []),
  ...draft.value.days.flatMap((d) => d.photos.map((p) => p.src)),
])

// the draft can be rebuilt with fresh ids (load latest, restore, a newer stored version): keep the same position,
// and if that day is gone go back to the day list
let lastIndex = -1
function follow() {
  if (index.value >= 0) { lastIndex = index.value; return }
  const d = draft.value.days[lastIndex]
  void router.replace(d ? `${base}/edit/day/${d.id}` : `${base}/edit`)
}
onMounted(follow) // after useTripEditor's onMounted ran editor.start()
watch(index, follow)

function updateDay(fn: (d: DraftDay) => DraftDay) {
  const id = props.id
  editor.update((x) => ({ ...x, days: x.days.map((d) => (d.id === id ? fn(d) : d)) }))
}

// --- items
const itemForm = ref<{ item: DraftItem | null } | null>(null)
const menu = ref<DraftItem | null>(null)
const removingItem = ref<DraftItem | null>(null)

function saveItem(it: DraftItem) {
  updateDay((d) => ({ ...d, items: upsert(d.items, it) }))
  itemForm.value = null
}
function deleteItem(id: string) {
  undo.remove({ kind: 'item', dayId: props.id, id }, 'รายการ')
}
function moveTo(it: DraftItem, to: DraftDay, i: number) {
  menu.value = null
  editor.update((x) => moveItemToDay(x, props.id, it.id, to.id))
  showToast(`ย้ายไป ${dayName(to, i)} แล้ว`)
}
function confirmRemoveItem() {
  const it = removingItem.value
  removingItem.value = null
  if (it) deleteItem(it.id)
}

// --- cards / photos
const cardForm = ref<{ card: DraftCard | null } | null>(null)
const photoForm = ref<{ photo: DraftPhoto | null } | null>(null)
const removing = ref<{ kind: 'card' | 'photo'; id: string; name: string } | null>(null)
const metaOpen = ref(false)

function saveCard(c: DraftCard) {
  updateDay((d) => ({ ...d, cards: upsert(d.cards, c) }))
  cardForm.value = null
}
function savePhoto(p: DraftPhoto) {
  updateDay((d) => ({ ...d, photos: upsert(d.photos, p) }))
  photoForm.value = null
}
function confirmRemove() {
  const r = removing.value
  removing.value = null
  if (!r) return
  undo.remove({ kind: r.kind, dayId: props.id, id: r.id }, r.kind === 'card' ? 'การ์ด' : 'รูป')
}
/** the forms have their own two-step delete confirm */
function formDelete(kind: 'item' | 'card' | 'photo') {
  const item = itemForm.value?.item
  const card = cardForm.value?.card
  const photo = photoForm.value?.photo
  if (kind === 'item' && item) deleteItem(item.id)
  if (kind === 'card' && card) undo.remove({ kind: 'card', dayId: props.id, id: card.id }, 'การ์ด')
  if (kind === 'photo' && photo) undo.remove({ kind: 'photo', dayId: props.id, id: photo.id }, 'รูป')
  itemForm.value = null; cardForm.value = null; photoForm.value = null
}
function saveMeta(d: DraftDay) {
  updateDay(() => d)
  metaOpen.value = false
}

const itemTitle = (it: DraftItem) => plainText(it.title) || '(ไม่มีชื่อ)'
const btn = 'grid size-11 shrink-0 place-items-center rounded-full text-navy disabled:opacity-30'
</script>

<template>
  <p v-if="!hasGuide" class="py-16 text-center text-sm text-mute">ทริปนี้ยังไม่มีแผนรายวัน</p>
  <template v-else-if="day">
    <PageHeader :kicker="dayName(day, index)" :title="day.title || 'ยังไม่มีหัวข้อ'" :sub="day.transport" :accent="day.accent">
      <div class="mt-3 flex flex-wrap gap-2">
        <RouterLink :to="`${base}/edit`" class="btn-ghost min-h-11 !py-1.5 text-sm"><ChevronLeft class="size-4" /> ทุกวัน</RouterLink>
        <button v-if="canEdit" type="button" class="btn-ghost min-h-11 !py-1.5 text-sm" @click="metaOpen = true"><Pencil class="size-4" /> แก้หัววัน</button>
      </div>
      <p class="mt-2 text-xs text-mute">{{ day.date ?? 'ไม่ระบุวันที่' }} · {{ day.tz ?? '+08:00' }}{{ day.city ? ` · ${day.city}` : '' }}</p>
    </PageHeader>

    <div class="space-y-6 px-4">
      <section v-if="!canEdit" class="card flex items-center gap-3">
        <Lock class="size-6 shrink-0 text-navy" />
        <p class="flex-1 text-sm">ต้องใส่รหัส 6 หลักก่อนแก้แผน (ดูได้อย่างเดียว)</p>
        <button type="button" class="btn-primary min-h-11 shrink-0" @click="unlockOpen = true">ใส่รหัส</button>
      </section>

      <!-- items -->
      <section>
        <h2 class="mb-2 text-lg font-bold">รายการ <span class="text-sm font-normal text-mute">({{ day.items.length }})</span></h2>
        <p v-if="!day.items.length" class="card text-center text-sm text-mute">ยังไม่มีรายการ</p>
        <ol class="space-y-2">
          <li v-for="(it, i) in day.items" :key="it.id" class="card flex items-center gap-1 !py-1.5 !pr-1 !pl-3">
            <button type="button" class="min-w-0 flex-1 py-1.5 text-left disabled:cursor-default" :disabled="!canEdit" @click="itemForm = { item: it }">
              <span class="block text-xs font-bold" :style="{ color: day.accent }">
                {{ it.time || '—' }}
                <span v-if="it.tz" class="ml-1 rounded bg-sand px-1 text-[0.65rem] font-semibold text-ink">{{ it.tz }}</span>
                <span v-if="it.minor" class="ml-1 text-[0.65rem] font-normal text-mute">ย่อย</span>
              </span>
              <span class="block truncate text-sm font-semibold" :class="it.minor ? 'text-ink/70' : ''">{{ itemTitle(it) }}</span>
            </button>
            <template v-if="canEdit">
              <button type="button" :class="btn" :disabled="i === 0" :aria-label="`เลื่อน ${itemTitle(it)} ขึ้น`"
                      @click="updateDay((d) => ({ ...d, items: move(d.items, i, -1) }))"><ArrowUp class="size-5" /></button>
              <button type="button" :class="btn" :disabled="i === day.items.length - 1" :aria-label="`เลื่อน ${itemTitle(it)} ลง`"
                      @click="updateDay((d) => ({ ...d, items: move(d.items, i, 1) }))"><ArrowDown class="size-5" /></button>
              <button type="button" :class="btn" :aria-label="`เมนู ${itemTitle(it)}`" @click="menu = it"><Ellipsis class="size-5" /></button>
            </template>
          </li>
        </ol>
        <button v-if="canEdit" type="button" class="btn-ghost mt-2 min-h-11 w-full" @click="itemForm = { item: null }"><Plus class="size-5" /> เพิ่มรายการ</button>
      </section>

      <!-- cards -->
      <section>
        <h2 class="mb-2 text-lg font-bold">การ์ดข้อมูล <span class="text-sm font-normal text-mute">({{ day.cards.length }})</span></h2>
        <ol class="space-y-2">
          <li v-for="(c, i) in day.cards" :key="c.id" class="card flex items-center gap-1 !py-1.5 !pr-1 !pl-3">
            <button type="button" class="min-w-0 flex-1 py-1.5 text-left disabled:cursor-default" :disabled="!canEdit" @click="cardForm = { card: c }">
              <span class="block truncate text-sm font-semibold text-navy">{{ c.title || '(ไม่มีหัวข้อ)' }}</span>
              <span class="block truncate text-xs text-mute">{{ plainText(c.body) }}</span>
            </button>
            <template v-if="canEdit">
              <button type="button" :class="btn" :disabled="i === 0" :aria-label="`เลื่อนการ์ด ${c.title} ขึ้น`"
                      @click="updateDay((d) => ({ ...d, cards: move(d.cards, i, -1) }))"><ArrowUp class="size-5" /></button>
              <button type="button" :class="btn" :disabled="i === day.cards.length - 1" :aria-label="`เลื่อนการ์ด ${c.title} ลง`"
                      @click="updateDay((d) => ({ ...d, cards: move(d.cards, i, 1) }))"><ArrowDown class="size-5" /></button>
              <button type="button" :class="[btn, '!text-brick']" :aria-label="`ลบการ์ด ${c.title}`"
                      @click="removing = { kind: 'card', id: c.id, name: c.title || 'การ์ดนี้' }"><Trash2 class="size-5" /></button>
            </template>
          </li>
        </ol>
        <button v-if="canEdit" type="button" class="btn-ghost mt-2 min-h-11 w-full" @click="cardForm = { card: null }"><Plus class="size-5" /> เพิ่มการ์ด</button>
      </section>

      <!-- photos -->
      <section>
        <h2 class="mb-2 text-lg font-bold">รูป <span class="text-sm font-normal text-mute">({{ day.photos.length }})</span></h2>
        <ol class="space-y-2">
          <li v-for="(p, i) in day.photos" :key="p.id" class="card flex items-center gap-1 !py-1.5 !pr-1 !pl-1.5">
            <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default" :disabled="!canEdit" @click="photoForm = { photo: p }">
              <img :src="p.src" alt="" class="size-14 shrink-0 rounded-xl object-cover" loading="lazy" />
              <span class="line-clamp-2 min-w-0 text-xs text-mute">{{ p.caption || '(ไม่มีคำบรรยาย)' }}</span>
            </button>
            <template v-if="canEdit">
              <button type="button" :class="btn" :disabled="i === 0" aria-label="เลื่อนรูปขึ้น"
                      @click="updateDay((d) => ({ ...d, photos: move(d.photos, i, -1) }))"><ArrowUp class="size-5" /></button>
              <button type="button" :class="btn" :disabled="i === day.photos.length - 1" aria-label="เลื่อนรูปลง"
                      @click="updateDay((d) => ({ ...d, photos: move(d.photos, i, 1) }))"><ArrowDown class="size-5" /></button>
              <button type="button" :class="[btn, '!text-brick']" aria-label="เอารูปออก"
                      @click="removing = { kind: 'photo', id: p.id, name: p.caption || 'รูปนี้' }"><Trash2 class="size-5" /></button>
            </template>
          </li>
        </ol>
        <button v-if="canEdit" type="button" class="btn-ghost mt-2 min-h-11 w-full" @click="photoForm = { photo: null }"><ImagePlus class="size-5" /> เพิ่มรูป</button>
      </section>

      <GuideSaveBar v-if="canEdit || dirty" :dirty="dirty" :saving="editor.saving.value" :bytes="editor.bytes.value" :errors="errors"
                    :error="editor.error.value" :conflict="editor.conflict.value" :saved-version="editor.savedVersion.value"
                    :needs-unlock="editor.needsUnlock.value" :sql-missing="editor.sqlMissing.value" :dropped="editor.dropped.value" :draft-stored="editor.draftStored.value"
                    @save="save" @reload="reload" @copy="copyDraft" @unlock="unlockOpen = true" @history="historyOpen = true" @jump="jump" />
    </div>

    <!-- item menu: move to another day / delete -->
    <div v-if="menu" class="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" @click.self="menu = null">
      <div v-sheet class="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 sm:rounded-3xl" role="dialog" aria-modal="true" aria-label="เมนูรายการ"
           style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom))" @keydown.esc="menu = null">
        <div class="mb-3 flex items-center justify-between gap-2">
          <h2 class="min-w-0 truncate text-lg font-bold">{{ itemTitle(menu) }}</h2>
          <button type="button" class="grid size-11 shrink-0 place-items-center rounded-full hover:bg-black/5" aria-label="ปิด" @click="menu = null"><X class="size-5" /></button>
        </div>
        <button type="button" class="btn-ghost mb-3 min-h-11 w-full" @click="itemForm = { item: menu }; menu = null"><Pencil class="size-4" /> แก้ไขรายการ</button>
        <p class="label">ย้ายไปวัน…</p>
        <div class="space-y-2">
          <button v-for="o in otherDays" :key="o.d.id" type="button" class="card flex min-h-11 w-full items-center gap-2 !p-3 text-left active:opacity-70"
                  @click="moveTo(menu, o.d, o.i)">
            <MoveRight class="size-4 shrink-0" :style="{ color: o.d.accent }" />
            <span class="min-w-0 flex-1 truncate text-sm"><b>{{ dayName(o.d, o.i) }}</b> · {{ o.d.title || 'ยังไม่มีหัวข้อ' }}</span>
          </button>
          <p v-if="!otherDays.length" class="text-sm text-mute">ไม่มีวันอื่น</p>
        </div>
        <button type="button" class="btn-ghost mt-4 min-h-11 w-full !text-brick" @click="removingItem = menu; menu = null"><Trash2 class="size-4" /> ลบรายการนี้</button>
      </div>
    </div>

    <ItemForm v-if="itemForm" :item="itemForm.item" @save="saveItem" @delete="formDelete('item')" @close="itemForm = null" />
    <CardForm v-if="cardForm" :card="cardForm.card" @save="saveCard"
              @delete="formDelete('card')" @close="cardForm = null" />
    <PhotoForm v-if="photoForm" :trip-id="ctx.trip.value.id" :slug="slug" :photo="photoForm.photo" :bundled="bundled" @save="savePhoto"
               @delete="formDelete('photo')" @close="photoForm = null" />
    <DayMetaForm v-if="metaOpen" :day="day" :used-accents="usedAccents" @save="saveMeta" @close="metaOpen = false" />
    <ConfirmSheet v-if="removingItem" :title="`ลบ “${itemTitle(removingItem)}”?`" message="กดบันทึกก่อนถึงจะมีผล" confirm-label="ลบรายการ"
                  @confirm="confirmRemoveItem" @cancel="removingItem = null" />
    <ConfirmSheet v-if="removing" :title="removing.kind === 'card' ? `ลบการ์ด “${removing.name}”?` : 'เอารูปนี้ออกจากวัน?'"
                  :message="removing.kind === 'photo' ? 'ไฟล์รูปยังเก็บไว้ที่เดิม แค่ไม่แสดงในวันนี้' : 'กดบันทึกก่อนถึงจะมีผล'"
                  :confirm-label="removing.kind === 'card' ? 'ลบการ์ด' : 'เอาออก'" @confirm="confirmRemove" @cancel="removing = null" />
  </template>

  <UndoSnackbar :visible="undo.visible.value" :label="undo.label.value" @undo="undo.undo()" />
  <ConfirmSheet v-if="leaving" title="ทิ้งการแก้ไข?" message="ยังไม่ได้บันทึก ถ้าออกตอนนี้การแก้ไขจะหายไป" confirm-label="ทิ้งแล้วออก" cancel-label="อยู่ต่อ"
                @confirm="answerLeave(true)" @cancel="answerLeave(false)" />
  <GuideHistorySheet v-if="historyOpen" :load="editor.history" :current="editor.baseVersion.value" :dirty="dirty" :busy="restoring"
                     @restore="restore" @unlock="historyOpen = false; unlockOpen = true" @close="historyOpen = false" />
  <VaultUnlockSheet v-if="unlockOpen" :slug="slug" title="ใส่รหัสเพื่อแก้แผน" @unlocked="onUnlocked" @close="unlockOpen = false" />
</template>
