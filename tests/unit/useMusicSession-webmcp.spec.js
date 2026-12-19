import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMusicAdmin } from '../../src/composables/useMusicAdmin.js'
import { SessionChangedError } from '../../src/composables/useMusicSession.js'

// The session checks behind the WebMCP write tools: which session is
// current, and writeApi refusing to send or to return across a change.
// fetch is a local fake; nothing reaches music-gas.
const routeFetch = (handler) => {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, opts) => {
      const body = JSON.parse(opts.body)
      calls.push(body)
      return { json: async () => handler(body) }
    }),
  )
  return calls
}

const okHandler = (body) =>
  body.action === 'list_tracks' ? { ok: true, tracks: [], meta: {} } : { ok: true }

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.location.hash = ''
})

describe('useMusicSession WebMCP session checks', () => {
  it('has no session before sign-in', () => {
    const admin = useMusicAdmin()
    expect(admin.currentSession()).toBeNull()
  })

  it('uses the owner session while it is the one saved on this device', async () => {
    const calls = routeFetch(okHandler)
    localStorage.setItem('music-admin-session-token', 'saved')
    const admin = useMusicAdmin()
    await admin.restoreSession()
    const session = admin.currentSession()
    expect(session).toEqual({ epoch: expect.any(Number), share: false })
    expect(admin.isCurrent(session)).toBe(true)
    calls.length = 0
    expect(await admin.writeApi(session, { action: 'regenerate_article' })).toEqual({ ok: true })
    expect(calls[0]).toEqual({ action: 'regenerate_article', idToken: null, session_token: 'saved' })

    localStorage.setItem('music-admin-session-token', 'other')
    expect(admin.currentSession()).toBeNull()
    await expect(admin.writeApi(session, { action: 'regenerate_article' })).rejects.toBeInstanceOf(SessionChangedError)
    localStorage.removeItem('music-admin-session-token')
    expect(admin.currentSession()).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('ends the session on logout, and a new sign-in is a different session', async () => {
    routeFetch(okHandler)
    localStorage.setItem('music-admin-session-token', 'saved')
    const admin = useMusicAdmin()
    await admin.restoreSession()
    const first = admin.currentSession()
    admin.logout()
    expect(admin.currentSession()).toBeNull()
    localStorage.setItem('music-admin-session-token', 'saved')
    await admin.restoreSession()
    expect(admin.currentSession().epoch).not.toBe(first.epoch)
    expect(admin.isCurrent(first)).toBe(false)
  })

  it('does not return a result when the session ends during the request', async () => {
    let admin
    routeFetch((body) => {
      if (body.action === 'update_meta') admin.logout()
      return okHandler(body)
    })
    localStorage.setItem('music-admin-session-token', 'saved')
    admin = useMusicAdmin()
    await admin.restoreSession()
    const session = admin.currentSession()
    await expect(admin.writeApi(session, { action: 'update_meta', meta: {} })).rejects.toThrow('session changed')
  })

  it('treats an expired owner session answer as the end of the session', async () => {
    routeFetch((body) =>
      body.action === 'list_tracks' ? { ok: true, tracks: [], meta: {} } : { ok: false, error: 'session expired or invalid' },
    )
    localStorage.setItem('music-admin-session-token', 'saved')
    const admin = useMusicAdmin()
    await admin.restoreSession()
    const session = admin.currentSession()
    await expect(admin.writeApi(session, { action: 'regenerate_article' })).rejects.toBeInstanceOf(SessionChangedError)
    expect(admin.phase.value).toBe('gate')
  })

  it('uses a share link only while it is in the address bar and not expired', async () => {
    let expires = new Date(Date.now() + 3600e3).toISOString()
    routeFetch((body) =>
      body.action === 'list_tracks'
        ? { ok: true, tracks: [], meta: {}, _share: { expires_at: expires } }
        : { ok: false, error: 'invalid share session' },
    )
    window.location.hash = '#share=tok'
    const admin = useMusicAdmin()
    await admin.initFromHash(window.location.hash)
    const session = admin.currentSession()
    expect(session).toEqual({ epoch: expect.any(Number), share: true })

    window.location.hash = '#share=another'
    expect(admin.currentSession()).toBeNull()
    window.location.hash = '#share=tok'
    expect(admin.currentSession()).toEqual(session)

    admin.shareExpiresAt.value = new Date(Date.now() - 1000).toISOString()
    expect(admin.currentSession()).toBeNull()
    admin.shareExpiresAt.value = expires

    // The backend says the link is dead: the session ends.
    await expect(admin.writeApi(session, { action: 'regenerate_article' })).rejects.toBeInstanceOf(SessionChangedError)
    expect(admin.phase.value).toBe('share-expired')
    expect(admin.currentSession()).toBeNull()
  })
})
