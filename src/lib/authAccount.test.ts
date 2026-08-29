import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findUserForProviderLogin } from './authAccount'

type EqCall = { column: string; value: unknown }

function mockFrom(handlers: {
  selectById: Map<string, { data: unknown; error: { message: string } | null }>
  updateResult?: { data: unknown; error: { message: string } | null }
}) {
  const selectEqs: EqCall[] = []
  const updateEqs: EqCall[] = []

  return {
    selectEqs,
    updateEqs,
    from: (table: string) => {
      if (table !== 'users') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: (column: string, value: unknown) => {
            selectEqs.push({ column, value })
            return {
              maybeSingle: async () =>
                handlers.selectById.get(String(value)) ?? { data: null, error: null }
            }
          }
        }),
        update: () => ({
          eq: (column: string, value: unknown) => {
            updateEqs.push({ column, value })
            return {
              eq: (column2: string, value2: unknown) => {
                updateEqs.push({ column: column2, value: value2 })
                return {
                  select: () => ({
                    maybeSingle: async () =>
                      handlers.updateResult ?? { data: null, error: null }
                  })
                }
              }
            }
          }
        })
      }
    }
  }
}

describe('findUserForProviderLogin', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('returns the namespaced GitHub row when it already exists', async () => {
    const user = { id: 9, twitter_id: 'github:140108872' }
    const db = mockFrom({
      selectById: new Map([['github:140108872', { data: user, error: null }]])
    })

    const result = await findUserForProviderLogin(
      db as never,
      'github',
      '140108872'
    )

    expect(result).toEqual({ ok: true, user, claimedLegacy: false })
  })

  it('does not let an X login claim a GitHub-looking unprefixed row', async () => {
    const githubUser = {
      id: 9,
      twitter_id: '140108872',
      twitter_profile_image: 'https://avatars.githubusercontent.com/u/140108872'
    }
    const db = mockFrom({
      selectById: new Map([
        ['x:140108872', { data: null, error: null }],
        ['140108872', { data: githubUser, error: null }]
      ])
    })

    const result = await findUserForProviderLogin(db as never, 'x', '140108872')

    expect(result).toEqual({ ok: true, user: null })
    expect(db.updateEqs).toEqual([])
  })

  it('lets GitHub claim and prefix an ambiguous legacy row', async () => {
    const legacy = { id: 4, twitter_id: '99', twitter_profile_image: null, is_admin: false }
    const claimed = { ...legacy, twitter_id: 'github:99' }
    const db = mockFrom({
      selectById: new Map([
        ['github:99', { data: null, error: null }],
        ['99', { data: legacy, error: null }]
      ]),
      updateResult: { data: claimed, error: null }
    })

    const result = await findUserForProviderLogin(db as never, 'github', '99')

    expect(result).toEqual({ ok: true, user: claimed, claimedLegacy: true })
    expect(db.updateEqs).toEqual([
      { column: 'id', value: 4 },
      { column: 'twitter_id', value: '99' }
    ])
  })

  it('refuses to let X claim an ambiguous unprefixed row', async () => {
    const legacy = { id: 4, twitter_id: '99', twitter_profile_image: null }
    const db = mockFrom({
      selectById: new Map([
        ['x:99', { data: null, error: null }],
        ['99', { data: legacy, error: null }]
      ])
    })

    const result = await findUserForProviderLogin(db as never, 'x', '99')

    expect(result).toEqual({ ok: true, user: null })
  })
})
