import { computed, getCurrentInstance, onBeforeUnmount, ref, type Ref } from 'vue'
import { canRestore, restoreRemoved, takeOut, type Draft, type RemoveTarget, type Removed } from './guideEdit'

/** how long "ลบแล้ว · เลิกทำ" stays */
export const UNDO_MS = 6000

interface EditorLike { draft: Readonly<Ref<Draft>>; update(fn: (d: Draft) => Draft): void }

/**
 * One-step undo for deletes in the plan editor. `remove` deletes through the editor and remembers the node + index;
 * `undo` puts it back (ids kept). The offer disappears after UNDO_MS, when a newer delete replaces it, or when it can
 * no longer be restored (e.g. the parent day was deleted meanwhile).
 */
export function useUndo(editor: EditorLike) {
  const pending = ref<Removed | null>(null)
  const label = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined

  const clear = () => { clearTimeout(timer); pending.value = null }
  const visible = computed(() => !!pending.value && canRestore(editor.draft.value, pending.value))

  function remove(t: RemoveTarget, what = ''): boolean {
    const { removed } = takeOut(editor.draft.value, t)
    if (!removed) return false
    editor.update((d) => takeOut(d, t).draft)
    clearTimeout(timer)
    pending.value = removed
    label.value = what
    timer = setTimeout(clear, UNDO_MS)
    return true
  }

  function undo(): void {
    const r = pending.value
    if (!r) return
    clear()
    editor.update((d) => restoreRemoved(d, r))
  }

  if (getCurrentInstance()) onBeforeUnmount(clear)
  return { visible, label, remove, undo, dismiss: clear }
}
