import { describe, expect, it, vi } from 'vitest'
import { deleteAllowed, deleteTripForGood } from './tripDelete'
import { VaultAuthError } from './vaultRepo'

describe('deleteAllowed', () => {
  it.each<[string, string, string, boolean, boolean]>([
    ['throw-away trip, nothing typed', 'test', '', false, true],
    ['real trip, nothing typed', 'ชิงเต่า 青岛', '', true, false],
    ['real trip, wrong name', 'ชิงเต่า 青岛', 'ชิงเต่า', true, false],
    ['real trip, exact name', 'ชิงเต่า 青岛', 'ชิงเต่า 青岛', true, true],
    ['real trip, surrounding spaces ok', 'ชิงเต่า 青岛', '  ชิงเต่า 青岛 ', true, true],
    ['empty name never matches empty typing', '', '', true, false],
  ])('%s', (_n, name, typed, hasGuide, want) => {
    expect(deleteAllowed(name, typed, hasGuide)).toBe(want)
  })
})

describe('deleteTripForGood', () => {
  const trip = { id: 'i1', slug: 'qingdao-2027' }
  it('passes slug and token to the repo', async () => {
    const remove = vi.fn(async () => {})
    expect(await deleteTripForGood(remove, trip, 'tok')).toBe('ok')
    expect(remove).toHaveBeenCalledWith('i1', { slug: 'qingdao-2027', token: 'tok' })
  })
  it('works without a token (trip without a vault / demo mode)', async () => {
    const remove = vi.fn(async () => {})
    expect(await deleteTripForGood(remove, trip, null)).toBe('ok')
    expect(remove).toHaveBeenCalledWith('i1', { slug: 'qingdao-2027', token: null })
  })
  it('VaultAuthError → needs_unlock (not an error)', async () => {
    expect(await deleteTripForGood(async () => { throw new VaultAuthError() }, trip, null)).toBe('needs_unlock')
  })
  it('other errors (e.g. "run SQL 011") are rethrown unchanged', async () => {
    await expect(deleteTripForGood(async () => { throw new Error('ต้องรัน SQL 011') }, trip, 'tok')).rejects.toThrow('SQL 011')
  })
})
