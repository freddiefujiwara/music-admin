import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// main.js runs on import: it mounts the app into #app and, in a staging
// build, shows the staging banner.
describe('main', () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
    sessionStorage.clear()
    document.body.innerHTML = '<div id="app"></div>'
    delete window.google
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ ok: false }) })),
    )
    vi.stubEnv('VITE_STAGING', '')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    delete window.google
    document.body.innerHTML = ''
  })

  it('mounts the app without a staging banner', async () => {
    await import('../../src/main.js')
    expect(document.getElementById('app').textContent).not.toBe('')
    expect(document.body.textContent).not.toContain('STAGING')
  })

  it('shows the staging banner in a staging build', async () => {
    vi.stubEnv('VITE_STAGING', '1')
    await import('../../src/main.js')
    expect(document.body.textContent).toContain('STAGING')
    expect(document.getElementById('app').textContent).not.toBe('')
  })
})
