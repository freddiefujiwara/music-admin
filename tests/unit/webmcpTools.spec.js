import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { buildMusicAdminTools, clampLimit, trimText } from '../../src/webmcpTools.js'
import { registerWebMcpTools } from '../../src/webmcp.js'

const TRACKS = [
  {
    row: 1, file: 'kawaguchi-blues.mp3', title: '川口ブルース', description: '説明A',
    instagram: 'https://instagram/a', suno: 'https://suno/a', youtube: '',
    publishedAt: '2026-11-13', durationSec: 125, lyrics: '歌詞A', sort: 1, published: true,
  },
  {
    row: 2, file: 'b.mp3', title: '曲B', publishedAt: '', durationSec: '', published: false,
  },
  { title: '壊れた行' },
]

function state(overrides = {}) {
  return {
    phase: ref('ready'),
    loading: ref(false),
    tracks: ref(TRACKS),
    meta: ref({ tags: '音楽、川口', suno_profile: 'https://suno.com/@x', intro: '導入', outro: '締め' }),
    archive: ref({ 'kawaguchi-blues.mp3': { exists: true, size: 1 }, 'b.mp3': { exists: false } }),
    ...overrides,
  }
}

const byName = (s) => Object.fromEntries(buildMusicAdminTools(s).map((t) => [t.name, t]))

describe('music-admin WebMCP tools', () => {
  it('are all read-only, snake_case, with an object input schema', () => {
    const list = buildMusicAdminTools(state())
    expect(list.map((t) => t.name)).toEqual(['list_songs', 'get_song', 'get_article_settings'])
    for (const t of list) {
      expect(t.name).toMatch(/^[a-z_]+$/)
      expect(t.annotations.readOnlyHint).toBe(true)
      expect(t.inputSchema.type).toBe('object')
    }
  })

  it('register all tools with a fake model context', () => {
    const names = []
    const list = buildMusicAdminTools(state())
    registerWebMcpTools(list, { scope: { document: { modelContext: { registerTool: (t) => names.push(t.name) } } } })
    expect(names).toEqual(list.map((t) => t.name))
  })

  it('list_songs returns summaries and filters', async () => {
    const tools = byName(state())
    const all = await tools.list_songs.execute()
    expect(all.total).toBe(3)
    expect(all.songs[0]).toEqual({
      row: 1,
      file: 'kawaguchi-blues.mp3',
      title: '川口ブルース',
      published: true,
      published_at: '2026-11-13',
      duration: '2:05',
      sort: 1,
      archive: 'ok',
    })
    expect(all.songs[1]).toMatchObject({ archive: 'missing', duration: '', sort: null })
    expect(all.songs[2]).toMatchObject({ row: null, file: '', archive: 'unknown' })
    expect((await tools.list_songs.execute({ published: 'published' })).songs.map((s) => s.file)).toEqual(['kawaguchi-blues.mp3'])
    expect((await tools.list_songs.execute({ published: 'unpublished' })).total).toBe(2)
    expect((await tools.list_songs.execute({ query: ' BLUES ' })).songs.map((s) => s.row)).toEqual([1])
    expect((await tools.list_songs.execute({ query: '曲b' })).songs.map((s) => s.row)).toEqual([2])
    expect((await tools.list_songs.execute({ query: '   ' })).total).toBe(3)
    expect((await tools.list_songs.execute({ limit: 1 })).songs).toHaveLength(1)
  })

  it('get_song returns one song with its long fields', async () => {
    const tools = byName(state())
    expect(await tools.get_song.execute({ file: 'kawaguchi-blues.mp3' })).toMatchObject({
      title: '川口ブルース',
      description: '説明A',
      lyrics: '歌詞A',
      suno: 'https://suno/a',
      youtube: '',
      instagram: 'https://instagram/a',
      archive_url: 'https://archive.org/download/freddiefujiwara-kawaguchi-blues/kawaguchi-blues.mp3',
    })
    expect(await tools.get_song.execute({ file: 'b.mp3' })).toMatchObject({
      description: '',
      lyrics: '',
      suno: '',
      archive_url: null,
    })
    expect((await tools.get_song.execute({ file: 'nope.mp3' })).error).toMatch(/No song/)
    expect((await tools.get_song.execute({})).error).toMatch(/required/)
    expect((await tools.get_song.execute()).error).toMatch(/required/)
  })

  it('get_article_settings returns the meta fields', async () => {
    expect(await byName(state()).get_article_settings.execute()).toEqual({
      tags: '音楽、川口',
      suno_profile: 'https://suno.com/@x',
      intro: '導入',
      outro: '締め',
    })
    expect(await byName(state({ meta: ref({}) })).get_article_settings.execute()).toEqual({
      tags: '',
      suno_profile: '',
      intro: '',
      outro: '',
    })
  })

  it('return { error } before sign-in and while loading', async () => {
    const gate = byName(state({ phase: ref('gate') }))
    for (const tool of Object.values(gate)) {
      expect((await tool.execute({ file: 'b.mp3' })).error).toMatch(/Not signed in/)
    }
    const busy = byName(state({ loading: ref(true) }))
    expect((await busy.list_songs.execute({})).error).toMatch(/still loading/)
  })

  it('trimText and clampLimit keep outputs compact', () => {
    expect(trimText('あいう', 2)).toBe('あい…')
    expect(trimText(5)).toBe('')
    expect(trimText('x'.repeat(2001)).length).toBe(2001)
    expect(clampLimit('x')).toBe(20)
    expect(clampLimit(-3)).toBe(1)
    expect(clampLimit(999)).toBe(100)
  })
})
