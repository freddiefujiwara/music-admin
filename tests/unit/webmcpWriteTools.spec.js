import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { SessionChangedError } from '../../src/composables/useMusicSession.js'
import {
  NOT_SIGNED_IN,
  SESSION_CHANGED,
  buildMusicAdminWriteTools,
  songFieldsFrom,
} from '../../src/webmcpWriteTools.js'

// Every backend call is a fake writeApi; nothing reaches music-gas,
// the public site or the Internet Archive.
const TRACKS = [
  {
    row: 2, file: 'kawaguchi-blues.mp3', title: '川口ブルース', description: 'd', instagram: '',
    suno: 'https://suno.com/s/1', youtube: '', publishedAt: '2026-11-13', durationSec: 100,
    lyrics: 'la', sort: 1, published: true,
  },
  { row: 3, file: 'night-walk.mp3', title: '夜の散歩', published: false },
]

function setup({ session = { epoch: 1, share: false }, respond, ...over } = {}) {
  const state = { session }
  const calls = []
  const deps = {
    currentSession: vi.fn(() => state.session),
    isCurrent: vi.fn((s) => state.session?.epoch === s.epoch),
    writeApi: vi.fn(async (s, body) => {
      if (state.session?.epoch !== s.epoch) throw new SessionChangedError()
      calls.push(body)
      const res = respond ? await respond(body) : { ok: true }
      if (state.session?.epoch !== s.epoch) throw new SessionChangedError()
      return res
    }),
    tracks: ref(TRACKS),
    loading: ref(false),
    meta: ref({ tags: 'old', suno_profile: 'https://suno.com/@x', intro: 'i', outro: 'o' }),
    loadTracks: vi.fn(async () => {}),
    refreshArchiveBadges: vi.fn(async () => {}),
    onShareRevoked: vi.fn(),
    ...over,
  }
  const list = buildMusicAdminWriteTools(deps)
  return { state, calls, deps, list, t: Object.fromEntries(list.map((x) => [x.name, x])) }
}

const valid = {
  add_song: { file: 'new-song.mp3', title: '新曲' },
  update_song: { file: 'kawaguchi-blues.mp3', title: '改題' },
  delete_song: { file: 'night-walk.mp3', confirm: true },
  publish_song: { file: 'night-walk.mp3' },
  unpublish_song: { file: 'kawaguchi-blues.mp3' },
  update_article_settings: { tags: 'new' },
  regenerate_article: {},
  revoke_share_link: {},
}

describe('music-admin WebMCP write tools', () => {
  it('are write tools with object schemas; deletes and public rebuilds are destructive', () => {
    const { list } = setup()
    expect(list.map((x) => x.name)).toEqual(Object.keys(valid))
    for (const x of list) {
      expect(x.annotations.readOnlyHint).toBe(false)
      expect(x.inputSchema.type).toBe('object')
    }
    const destructive = list.filter((x) => x.annotations.destructiveHint).map((x) => x.name)
    expect(destructive).toEqual(['delete_song', 'publish_song', 'regenerate_article', 'revoke_share_link'])
    expect(list.find((x) => x.name === 'publish_song').description).toMatch(/publishes to public sites/)
    expect(list.find((x) => x.name === 'delete_song').inputSchema.required).toContain('confirm')
  })

  it.each(Object.keys(valid))('%s refuses when not signed in', async (name) => {
    const { t, calls } = setup({ session: null })
    expect(await t[name].execute(valid[name])).toEqual({ error: NOT_SIGNED_IN })
    expect(calls).toEqual([])
  })

  it.each(Object.keys(valid))('%s stops when the session switched before the request', async (name) => {
    const { t, calls, deps, state } = setup()
    deps.currentSession.mockImplementationOnce(() => ({ epoch: 1, share: false }))
    state.session = { epoch: 2, share: false }
    expect(await t[name].execute(valid[name])).toEqual({ error: SESSION_CHANGED })
    expect(calls).toEqual([])
  })

  it.each(Object.keys(valid))('%s returns nothing and refreshes nothing when the session ends during the request', async (name) => {
    const ctx = setup({
      respond: async () => {
        ctx.state.session = null
        return { ok: true, row: 9, steps: { sheet: 'ok' }, paragraphs: 3 }
      },
    })
    const out = await ctx.t[name].execute(valid[name])
    expect(out).toEqual({ error: SESSION_CHANGED })
    expect(ctx.deps.loadTracks).not.toHaveBeenCalled()
    expect(ctx.deps.refreshArchiveBadges).not.toHaveBeenCalled()
    expect(ctx.deps.onShareRevoked).not.toHaveBeenCalled()
    expect(ctx.deps.meta.value.tags).toBe('old')
  })

  it('does not return a result when the session ends during the screen refresh', async () => {
    const ctx = setup()
    ctx.deps.loadTracks.mockImplementation(async () => { ctx.state.session = { epoch: 5, share: true } })
    expect(await ctx.t.add_song.execute(valid.add_song)).toEqual({ error: SESSION_CHANGED })
  })

  it('reports backend refusals and transport failures', async () => {
    const { t } = setup({ respond: () => ({ ok: false, error: 'row mismatch' }) })
    expect(await t.update_song.execute(valid.update_song)).toEqual({ error: 'Could not update the song: row mismatch' })
    const bare = setup({ respond: () => ({ ok: false }) })
    expect(await bare.t.regenerate_article.execute()).toEqual({ error: 'Could not rebuild the article: unknown error' })
    const broken = setup({ respond: () => { throw new Error('offline') } })
    expect(await broken.t.publish_song.execute(valid.publish_song)).toEqual({ error: 'Could not publish the song: offline' })
    const odd = setup({ respond: () => { throw 'boom' } })
    expect(await odd.t.unpublish_song.execute(valid.unpublish_song)).toEqual({ error: 'Could not unpublish the song: boom' })
  })

  describe('add_song', () => {
    it('creates the row with the form payload and reloads the list', async () => {
      const { t, calls, deps } = setup({ respond: () => ({ ok: true, row: 7 }) })
      const out = await t.add_song.execute({ file: ' new-song.mp3 ', title: '新曲', duration_sec: 90, published: true })
      expect(out).toEqual({ ok: true, file: 'new-song.mp3', row: 7 })
      expect(calls[0]).toEqual({
        action: 'create_track',
        track: {
          file: 'new-song.mp3', title: '新曲', description: '', instagram: '', suno: '', youtube: '',
          published_at: '', duration_sec: 90, lyrics: '', sort: '', published: true,
        },
      })
      expect(deps.loadTracks).toHaveBeenCalledTimes(1)
    })

    it('says null for a missing row and does not reload after a refusal', async () => {
      const ok = setup()
      expect(await ok.t.add_song.execute(valid.add_song)).toEqual({ ok: true, file: 'new-song.mp3', row: null })
      const no = setup({ respond: () => ({ ok: false, error: 'exists' }) })
      expect((await no.t.add_song.execute(valid.add_song)).error).toMatch(/exists/)
      expect(no.deps.loadTracks).not.toHaveBeenCalled()
    })

    it('validates the file name, the title and the fields', async () => {
      const { t, calls } = setup()
      expect((await t.add_song.execute({ title: 'x' })).error).toMatch(/romaji slug/)
      expect((await t.add_song.execute({ file: 'Bad Name.mp3', title: 'x' })).error).toMatch(/romaji slug/)
      expect((await t.add_song.execute({ file: 'a.mp3' })).error).toMatch(/title is required/)
      expect((await t.add_song.execute({ file: 'a.mp3', title: '  ' })).error).toMatch(/title is required/)
      expect((await t.add_song.execute({ file: 'a.mp3', title: 'x', sort: 'first' })).error).toMatch(/sort must be a number/)
      expect(calls).toEqual([])
    })
  })

  describe('songFieldsFrom', () => {
    it('checks types, URLs, dates, length and title', () => {
      expect(songFieldsFrom({})).toEqual({ fields: {} })
      expect(songFieldsFrom({ file: 'ignored.mp3', lyrics: 'x', published: false })).toEqual({ fields: { lyrics: 'x', published: false } })
      expect(songFieldsFrom({ published: 'yes' }).error).toMatch(/published must be a boolean/)
      expect(songFieldsFrom({ duration_sec: Infinity }).error).toMatch(/duration_sec must be a number/)
      expect(songFieldsFrom({ duration_sec: -1 }).error).toMatch(/cannot be negative/)
      expect(songFieldsFrom({ suno: 'javascript:alert(1)' }).error).toMatch(/suno must be an http/)
      expect(songFieldsFrom({ youtube: '' })).toEqual({ fields: { youtube: '' } })
      expect(songFieldsFrom({ published_at: '13/11/2026' }).error).toMatch(/published_at/)
      expect(songFieldsFrom({ published_at: '2026-11-13', instagram: 'https://instagram.com/p/1' }).fields)
        .toEqual({ published_at: '2026-11-13', instagram: 'https://instagram.com/p/1' })
      expect(songFieldsFrom({ title: ' ' }).error).toMatch(/title cannot be empty/)
    })
  })

  describe('update_song', () => {
    it('keeps the fields left out and sends row and file as the edit form does', async () => {
      const { t, calls, deps } = setup()
      expect(await t.update_song.execute({ file: 'kawaguchi-blues.mp3', lyrics: 'new', sort: 4 })).toEqual({
        ok: true, file: 'kawaguchi-blues.mp3', changed: ['lyrics', 'sort'],
      })
      expect(calls[0]).toEqual({
        action: 'update_track',
        row: 2,
        file: 'kawaguchi-blues.mp3',
        track: {
          file: 'kawaguchi-blues.mp3', title: '川口ブルース', description: 'd', instagram: '',
          suno: 'https://suno.com/s/1', youtube: '', published_at: '2026-11-13', duration_sec: 100,
          lyrics: 'new', sort: 4, published: true,
        },
      })
      expect(deps.loadTracks).toHaveBeenCalledTimes(1)
    })

    it('needs a known song and at least one valid field', async () => {
      const { t, calls, deps } = setup()
      expect((await t.update_song.execute({ title: 'x' })).error).toMatch(/file is required/)
      expect((await t.update_song.execute({ file: 42, title: 'x' })).error).toMatch(/file is required/)
      expect((await t.update_song.execute({ file: 'nope.mp3', title: 'x' })).error).toMatch(/No song with file nope.mp3/)
      expect((await t.update_song.execute({ file: 'night-walk.mp3' })).error).toMatch(/at least one field/)
      expect((await t.update_song.execute({ file: 'night-walk.mp3', title: '' })).error).toMatch(/title cannot be empty/)
      deps.loading.value = true
      expect((await t.update_song.execute(valid.update_song)).error).toMatch(/still loading/)
      expect(calls).toEqual([])
    })
  })

  describe('delete_song', () => {
    it('needs confirm: true', async () => {
      const { t, calls } = setup()
      expect((await t.delete_song.execute({ file: 'night-walk.mp3' })).error).toMatch(/confirm: true/)
      expect((await t.delete_song.execute({ file: 'night-walk.mp3', confirm: 'yes' })).error).toMatch(/confirm: true/)
      expect((await t.delete_song.execute({ file: 'nope.mp3', confirm: true })).error).toMatch(/No song/)
      expect(calls).toEqual([])
    })

    it('deletes by row and file and re-reads the list even when the delete fails', async () => {
      const ok = setup()
      expect(await ok.t.delete_song.execute(valid.delete_song)).toEqual({ ok: true, file: 'night-walk.mp3', deleted: true })
      expect(ok.calls[0]).toEqual({ action: 'delete_track', row: 3, file: 'night-walk.mp3' })
      expect(ok.deps.loadTracks).toHaveBeenCalledTimes(1)
      const no = setup({ respond: () => ({ ok: false, error: 'gone' }) })
      expect((await no.t.delete_song.execute(valid.delete_song)).error).toMatch(/gone/)
      expect(no.deps.loadTracks).toHaveBeenCalledTimes(1)
    })
  })

  describe('publish_song / unpublish_song', () => {
    it('publishes, returns the steps, and refreshes the list and the IA badges', async () => {
      const { t, calls, deps } = setup({ respond: () => ({ ok: true, steps: { sheet: 'ok', archive: 'skipped_not_configured', article: 'ok' } }) })
      expect(await t.publish_song.execute(valid.publish_song)).toEqual({
        ok: true,
        file: 'night-walk.mp3',
        published: true,
        steps: { sheet: 'ok', archive: 'skipped_not_configured', article: 'ok' },
        steps_label: 'シート: OK / IA: スキップ（キー未設定） / 記事: OK',
      })
      expect(calls[0]).toEqual({ action: 'publish_track', row: 3, file: 'night-walk.mp3' })
      expect(deps.loadTracks).toHaveBeenCalledTimes(1)
      expect(deps.refreshArchiveBadges).toHaveBeenCalledTimes(1)
    })

    it('unpublishes and refreshes the list', async () => {
      const { t, calls, deps } = setup()
      expect(await t.unpublish_song.execute(valid.unpublish_song)).toEqual({ ok: true, file: 'kawaguchi-blues.mp3', published: false })
      expect(calls[0]).toEqual({ action: 'unpublish_track', row: 2, file: 'kawaguchi-blues.mp3' })
      expect(deps.loadTracks).toHaveBeenCalledTimes(1)
    })
  })

  describe('update_article_settings', () => {
    it('sends all four settings, changing only those given, and updates the screen', async () => {
      const { t, calls, deps } = setup()
      expect(await t.update_article_settings.execute({ intro: '新しい導入', suno_profile: '' })).toEqual({
        ok: true, changed: ['suno_profile', 'intro'],
      })
      expect(calls[0]).toEqual({ action: 'update_meta', meta: { tags: 'old', suno_profile: '', intro: '新しい導入', outro: 'o' } })
      expect(deps.meta.value).toEqual({ tags: 'old', suno_profile: '', intro: '新しい導入', outro: 'o' })
    })

    it('fills missing settings with "" and leaves the screen alone after a refusal', async () => {
      const { t, calls, deps } = setup({ respond: () => ({ ok: false, error: 'locked' }), meta: ref({}) })
      expect((await t.update_article_settings.execute({ tags: 't' })).error).toMatch(/locked/)
      expect(calls[0].meta).toEqual({ tags: 't', suno_profile: '', intro: '', outro: '' })
      expect(deps.meta.value).toEqual({})
    })

    it('validates input', async () => {
      const { t, calls } = setup()
      expect((await t.update_article_settings.execute()).error).toMatch(/at least one/)
      expect((await t.update_article_settings.execute({ tags: 3 })).error).toMatch(/tags must be a string/)
      expect((await t.update_article_settings.execute({ suno_profile: 'suno.com/@x' })).error).toMatch(/http/)
      expect(calls).toEqual([])
    })
  })

  it('regenerate_article returns the paragraph count', async () => {
    const { t, calls } = setup({ respond: () => ({ ok: true, paragraphs: 42 }) })
    expect(await t.regenerate_article.execute()).toEqual({ ok: true, paragraphs: 42 })
    expect(calls[0]).toEqual({ action: 'regenerate_article' })
    const bare = setup()
    expect(await bare.t.regenerate_article.execute({})).toEqual({ ok: true, paragraphs: null })
  })

  describe('revoke_share_link', () => {
    it('revokes as the owner and clears the issued link on screen', async () => {
      const { t, calls, deps } = setup()
      expect(await t.revoke_share_link.execute()).toEqual({ ok: true, revoked: true })
      expect(calls[0]).toEqual({ action: 'revoke_share' })
      expect(deps.onShareRevoked).toHaveBeenCalledTimes(1)
    })

    it('is refused for a share-link visitor, and keeps the screen after a refusal', async () => {
      const share = setup({ session: { epoch: 1, share: true } })
      expect((await share.t.revoke_share_link.execute()).error).toMatch(/Only the signed-in owner/)
      expect(share.calls).toEqual([])
      const no = setup({ respond: () => ({ ok: false, error: 'nope' }) })
      expect((await no.t.revoke_share_link.execute()).error).toMatch(/nope/)
      expect(no.deps.onShareRevoked).not.toHaveBeenCalled()
    })
  })
})
