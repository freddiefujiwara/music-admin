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
  it('registers read and write tools on mount and aborts them on unmount', async () => {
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

    expect(registered.map((r) => r.tool.name)).toEqual([
      'list_songs', 'get_song', 'get_article_settings',
      'add_song', 'update_song', 'delete_song', 'publish_song', 'unpublish_song',
      'update_article_settings', 'regenerate_article', 'revoke_share_link',
    ])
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

  it('write tools act as the page session and update what the page shows', async () => {
    const registered = {}
    document.modelContext = { registerTool: (tool) => { registered[tool.name] = tool } }
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, opts) => {
        const body = JSON.parse(opts.body)
        calls.push(body)
        const res = body.action === 'list_tracks'
          ? { ok: true, tracks: [{ row: 1, file: 'a.mp3', title: '曲A', published: true }], meta: { tags: 't' } }
          : body.action === 'issue_share'
            ? { ok: true, share_token: 'tok', expires_at: '2099-01-01T00:00:00.000Z' }
            : { ok: true, exists: true }
        return { json: async () => res }
      }),
    )
    localStorage.setItem('music-admin-session-token', 'saved')
    window.location.hash = ''
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()

    expect(await registered.update_article_settings.execute({ intro: 'こんにちは' })).toEqual({ ok: true, changed: ['intro'] })
    expect(calls.at(-1)).toMatchObject({ action: 'update_meta', session_token: 'saved', meta: { tags: 't', intro: 'こんにちは' } })
    expect(await registered.get_article_settings.execute()).toMatchObject({ intro: 'こんにちは' })

    // An issued link on the share tab disappears after the tool revokes it.
    await wrapper.findAll('.main-tab').at(3).trigger('click')
    await wrapper.findAll('button').find((b) => b.text().includes('発行')).trigger('click')
    await flushPromises()
    expect(wrapper.find('.share-url-input').exists()).toBe(true)
    expect(await registered.revoke_share_link.execute()).toEqual({ ok: true, revoked: true })
    await flushPromises()
    expect(wrapper.find('.share-url-input').exists()).toBe(false)

    // After sign-out the tools refuse and send nothing.
    await wrapper.find('button[title="サインアウト"]').trigger('click')
    const before = calls.length
    expect((await registered.regenerate_article.execute()).error).toMatch(/Not signed in/)
    expect(calls).toHaveLength(before)
    wrapper.unmount()
  })
})
