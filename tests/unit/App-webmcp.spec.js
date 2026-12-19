import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App.vue'

// Mounting the page registers the WebMCP tools once; they read the
// song list the page loaded, and unmounting unregisters them.
afterEach(() => {
  delete document.modelContext
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('App WebMCP registration', () => {
  it('registers read-only tools on mount and aborts them on unmount', async () => {
    const registered = []
    document.modelContext = {
      registerTool: (tool, options) => registered.push({ tool, signal: options.signal }),
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, opts) => {
        const body = JSON.parse(opts.body)
        const res = body.action === 'list_tracks'
          ? { ok: true, tracks: [{ row: 1, file: 'a.mp3', title: '曲A', published: true }], meta: {} }
          : { ok: true, exists: true }
        return { json: async () => res }
      }),
    )
    localStorage.setItem('music-admin-session-token', 'saved')
    window.location.hash = ''
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()

    expect(registered.map((r) => r.tool.name)).toEqual(['list_songs', 'get_song', 'get_article_settings'])
    const listSongs = registered[0].tool
    expect(await listSongs.execute({})).toEqual({
      total: 1,
      songs: [{
        row: 1, file: 'a.mp3', title: '曲A', published: true,
        published_at: '', duration: '', sort: null, archive: 'ok',
      }],
    })
    expect(registered[0].signal.aborted).toBe(false)
    wrapper.unmount()
    expect(registered[0].signal.aborted).toBe(true)
  })
})
