import { computed, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { copyText, showToast } from './copy'
import { describeErrors, errorTarget, leaveNeedsConfirm } from './editNav'
import type { GuideDoc } from './guideDoc'
import { useTrip } from './tripContext'
import { SQL_MISSING_MESSAGE } from './useGuide'
import { useUndo } from './useUndo'
import { useGuideEditor } from './useGuideEditor'

/**
 * Wiring shared by the three edit views (GuideEditView, DayEditView, PhrasesEditView):
 * trip context → useGuideEditor (one store per slug, so the draft survives moving between them),
 * the unlock / history sheets, save / copy / jump handlers and the "ทิ้งการแก้ไข?" leave guard.
 * Must be called from a component's setup (router guard + lifecycle hooks).
 */
const started = new Set<string>()

export function useTripEditor() {
  const ctx = useTrip()
  const router = useRouter()
  const base = ctx.base
  const slug = base.replace(/^\/t\//, '')

  const editor = useGuideEditor(slug, {
    base: (): GuideDoc => {
      const g = ctx.guide.value
      return g ? { days: g.days, phrases: g.phrases } : { days: [], phrases: [] }
    },
    version: () => ctx.meta.value.version,
    // the version is the server's answer only after guide_get finished successfully (not a cache / bundled fallback)
    ready: () => !ctx.meta.value.loading && ctx.meta.value.source === 'remote',
    dropped: () => ctx.meta.value.dropped ?? 0,
    sqlMissing: () => ctx.meta.value.error === SQL_MISSING_MESSAGE,
    onSaved: (v, d) => { ctx.applySaved(d, v) }, // editor gives (version, data), the context takes (data, version)
    reload: ctx.reloadGuide,
  })

  const undo = useUndo(editor)

  /** no token → no add/move/delete/save controls (AC-10) */
  const canEdit = computed(() => !editor.needsUnlock.value)
  const hasGuide = computed(() => !!ctx.guide.value)
  const unlockOpen = ref(false)
  const historyOpen = ref(false)
  const restoring = ref(false)
  const errors = computed(() => describeErrors(editor.errors.value, editor.draft.value))

  // editor.start() on a clean draft rebuilds it with fresh ids, which would break edit/day/:id links between
  // the edit views; so start once per slug, and again only when the stored version moved on
  const refresh = () => {
    if (!ctx.guide.value) return
    if (!started.has(slug)) { started.add(slug); editor.start(); return }
    if (!editor.dirty.value && !editor.saving.value && editor.baseVersion.value !== ctx.meta.value.version) editor.start()
  }
  onMounted(() => {
    refresh()
    if (ctx.guide.value && editor.needsUnlock.value) unlockOpen.value = true // AC-08
  })
  // the stored plan arrived (or changed) after the view opened: a clean draft follows it, so save uses the right version
  watch(() => ctx.meta.value.version, refresh)
  // guide_get finished: a resumed draft is now compared with the real version (review M1)
  watch(() => [ctx.meta.value.loading, ctx.meta.value.source, ctx.meta.value.version], () => editor.sync())
  // token expired during a save/history call (AC-11): the draft is kept, ask for the code again
  watch(() => editor.error.value?.kind, (k) => { if (k === 'auth') unlockOpen.value = true })

  async function save(note: string) {
    const r = await editor.save(note)
    if (r === 'ok') showToast('บันทึกแล้ว')
    else if (r === 'auth') unlockOpen.value = true
  }

  async function reload() {
    if (await editor.loadLatest()) showToast('โหลดแผนล่าสุดแล้ว')
  }

  async function copyDraft() {
    const text = editor.copyText()
    try {
      await navigator.clipboard.writeText(text)
      showToast('คัดลอกแผนของฉันแล้ว')
    } catch {
      await copyText(text) // execCommand fallback (old iOS / insecure context)
    }
  }

  async function restore(v: number) {
    restoring.value = true
    const r = await editor.restore(v)
    restoring.value = false
    historyOpen.value = false
    if (r === 'ok') showToast(`กู้คืน v${v} แล้ว`)
    else if (r === 'auth') unlockOpen.value = true
  }

  function jump(path: string) {
    const t = errorTarget(path, editor.draft.value)
    if (!t) return
    void router.push(t.kind === 'day' ? `${base}/edit/day/${t.id}` : `${base}/edit/phrases`)
  }

  function onUnlocked() {
    unlockOpen.value = false
    showToast('ปลดล็อกแล้ว แก้ไขได้')
  }

  // --- leaving with unsaved edits (AC-33): ConfirmSheet driven by a pending promise
  const leaving = ref<((ok: boolean) => void) | null>(null)
  onBeforeRouteLeave((to) => {
    if (!leaveNeedsConfirm(editor.dirty.value, to.fullPath, base)) return true
    return new Promise<boolean>((resolve) => { leaving.value = resolve }).then((ok) => {
      // drop the draft only once this view is gone: discarding now rebuilds the draft (fresh ids), and
      // DayEditView would follow that with a router.replace that cancels this navigation
      if (ok) discardOnUnmount = true
      return ok
    })
  })
  let discardOnUnmount = false
  onUnmounted(() => { if (discardOnUnmount) editor.discard() })
  function answerLeave(ok: boolean) {
    const r = leaving.value
    leaving.value = null
    r?.(ok)
  }

  const onUnload = (e: BeforeUnloadEvent) => {
    if (!editor.dirty.value) return
    e.preventDefault()
    e.returnValue = '' // legacy browsers need it set
  }
  onMounted(() => window.addEventListener('beforeunload', onUnload))
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', onUnload)
    answerLeave(false)
  })

  return {
    ctx, base, slug, editor, canEdit, hasGuide, errors, unlockOpen, historyOpen, restoring, leaving,
    save, reload, copyDraft, restore, jump, onUnlocked, answerLeave, undo,
  }
}
