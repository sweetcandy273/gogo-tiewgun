import { ref, type Ref } from 'vue'
import { me } from './me'
import { isNetworkError } from './outbox'
import { errMessage } from './repo'
import { CODE_RE, clearVault, failureMessage, readToken, writeToken, type VaultKV } from './vault'
import { vaultApi, VaultAuthError, type VaultApi } from './vaultRepo'

/**
 * The vault device token as a small composable (same rules and messages as BookingsView, which keeps
 * its own copy in v1). One shared token per trip slug, so the unlock sheet and the editor stay in sync.
 */

export const EXPIRED_MESSAGE = 'หมดอายุ ใส่รหัสอีกครั้ง'
export const OFFLINE_UNLOCK_MESSAGE = 'ไม่มีเน็ต ต้องต่อเน็ตตอนปลดล็อก'

export interface VaultTokenDeps {
  kv?: VaultKV
  api?: Pick<VaultApi, 'unlock'>
  /** device label stored with the token on the server */
  label?: () => string
  online?: () => boolean
}

export interface VaultToken {
  token: Readonly<Ref<string | null>>
  /** last failure / expiry message (Thai), null when there is nothing to show */
  message: Ref<string | null>
  unlocking: Readonly<Ref<boolean>>
  /** false when the token could not be stored on this device (it only lives in memory) */
  remembered: Readonly<Ref<boolean>>
  /** null on success (or when an unlock is already running), otherwise the Thai failure message */
  unlock(code: string): Promise<string | null>
  /** drop the token and the offline booking copy on this device */
  forget(msg?: string | null): void
  /** run fn with the token; VaultAuthError → forget(EXPIRED_MESSAGE) and undefined; other errors are rethrown */
  authed<T>(fn: (token: string) => Promise<T>): Promise<T | undefined>
}

// localStorage can throw (private mode, blocked) or be missing (node) → treat as "nothing stored"
const safeKV: VaultKV = {
  getItem: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  setItem: (k, v) => localStorage.setItem(k, v), // writeToken catches
  removeItem: (k) => localStorage.removeItem(k), // clearVault catches
}

const defaultOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine)

interface SlugState { token: Ref<string | null>; message: Ref<string | null>; unlocking: Ref<boolean>; remembered: Ref<boolean> }
const states = new Map<string, SlugState>()

export function useVaultToken(slug: string, deps: VaultTokenDeps = {}): VaultToken {
  const kv = deps.kv ?? safeKV
  const api = deps.api ?? vaultApi
  const label = deps.label ?? (() => me.value || 'device')
  const online = deps.online ?? defaultOnline

  let s = states.get(slug)
  if (!s) {
    s = { token: ref(null), message: ref(null), unlocking: ref(false), remembered: ref(true) }
    states.set(slug, s)
  }
  const st = s
  // re-sync from storage on every call (another tab may have unlocked or the token may have expired);
  // keep an in-memory-only token when storage cannot hold it
  const stored = readToken(kv, slug)?.token ?? null
  if (stored || st.remembered.value) st.token.value = stored

  function forget(msg: string | null = null): void {
    clearVault(kv, slug)
    st.token.value = null
    st.remembered.value = true
    st.message.value = msg
  }

  async function unlock(code: string): Promise<string | null> {
    if (st.unlocking.value) return null
    if (!CODE_RE.test(code)) return (st.message.value = failureMessage({ ok: false, reason: 'bad_format' }))
    st.unlocking.value = true
    st.message.value = null
    try {
      const r = await api.unlock(slug, code, label())
      if (!r.ok) return (st.message.value = failureMessage(r))
      st.remembered.value = writeToken(kv, slug, { token: r.token, expires_at: r.expires_at })
      st.token.value = r.token
      return null
    } catch (e) {
      return (st.message.value = isNetworkError(e, online()) ? OFFLINE_UNLOCK_MESSAGE : errMessage(e))
    } finally {
      st.unlocking.value = false
    }
  }

  async function authed<T>(fn: (token: string) => Promise<T>): Promise<T | undefined> {
    const t = st.token.value
    if (!t) return undefined
    try {
      return await fn(t)
    } catch (e) {
      if (e instanceof VaultAuthError) { forget(EXPIRED_MESSAGE); return undefined }
      throw e
    }
  }

  return { token: st.token, message: st.message, unlocking: st.unlocking, remembered: st.remembered, unlock, forget, authed }
}
