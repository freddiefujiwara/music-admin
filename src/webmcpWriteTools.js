// WebMCP write tools for music-admin: the writes the signed-in screen
// can do (add, edit, delete, publish and unpublish a song, save the
// article settings, rebuild the article, revoke the share link), as
// tools an AI agent in the browser can call.
//
// They send the same music-gas actions as the screen, through the
// session's writeApi: it works only while the page is signed in (the
// owner session saved on this device, or the share link in the address
// bar, not expired), and it checks that right before every request and
// again when the request answers. When the session changed meanwhile
// (sign-out, another share link, expiry), the tool returns an error and
// does not touch the screen. The tools never see or return a token or
// a share URL.
//
// Several of these change the public Songs of Kawaguchi site, the
// Internet Archive or the article; their descriptions say so.
import { SessionChangedError } from './composables/useMusicSession.js'
import { TRACK_FIELDS } from './constants/app.js'
import { formFromTrack, isValidTrackFile, publishStepsLabel, trackPayload } from './utils/tracks.js'

export const NOT_SIGNED_IN =
  'Not signed in, or the session has ended. Sign in on the music-admin page (or open a share link) first.'
export const SESSION_CHANGED =
  'The session changed or ended while this was running (sign-out, another share link, or expiry). Nothing more was done; sign in on the page again.'
const META_FIELDS = ['tags', 'suno_profile', 'intro', 'outro']
const URL_FIELDS = ['instagram', 'suno', 'youtube']

const songFields = {
  title: { type: 'string', description: 'Song title.' },
  description: { type: 'string', description: 'Description.' },
  instagram: { type: 'string', description: 'Instagram URL ("" to clear).' },
  suno: { type: 'string', description: 'Suno URL ("" to clear).' },
  youtube: { type: 'string', description: 'YouTube URL ("" to clear).' },
  published_at: { type: 'string', description: 'Date as YYYY-MM-DD ("" to clear).' },
  duration_sec: { type: 'number', minimum: 0, description: 'Length in seconds.' },
  lyrics: { type: 'string', description: 'Lyrics.' },
  sort: { type: 'number', description: 'Sort order.' },
  published: {
    type: 'boolean',
    description:
      'The sheet\'s public flag. true can show the song on the public site; it does not upload to the Internet Archive or rebuild the article (use publish_song for that).',
  },
}
const fileField = {
  type: 'string',
  description: 'The song file name from list_songs, e.g. "kawaguchi-blues.mp3".',
}

// The song fields given in input, checked; { fields } or { error }.
export function songFieldsFrom(input) {
  const fields = {}
  for (const key of TRACK_FIELDS) {
    if (key === 'file' || input[key] === undefined) {
      continue
    }
    const value = input[key]
    const expected = songFields[key].type
    if (typeof value !== expected || (expected === 'number' && !Number.isFinite(value))) {
      return { error: `${key} must be a ${expected}.` }
    }
    fields[key] = value
  }
  for (const key of URL_FIELDS) {
    if (fields[key] && !/^https?:\/\/\S+$/.test(fields[key].trim())) {
      return { error: `${key} must be an http(s) URL, or "" to clear it.` }
    }
  }
  if (fields.published_at && !/^\d{4}-\d{2}-\d{2}$/.test(fields.published_at.trim())) {
    return { error: 'published_at must be a date like "2026-12-31", or "" to clear it.' }
  }
  if (fields.duration_sec < 0) {
    return { error: 'duration_sec cannot be negative.' }
  }
  if (fields.title !== undefined && !fields.title.trim()) {
    return { error: 'title cannot be empty.' }
  }
  return { fields }
}

/**
 * Build the music-admin WebMCP write tools.
 * @param {object} deps
 * @param {() => ({epoch: number, share: boolean}|null)} deps.currentSession
 * @param {(session, body) => Promise<object>} deps.writeApi  guarded api()
 * @param {(session) => boolean} deps.isCurrent
 * @param {object} deps.tracks  ref of the loaded song list
 * @param {object} deps.loading  ref: true while the list loads
 * @param {object} deps.meta  ref of the article settings
 * @param {() => Promise} deps.loadTracks
 * @param {() => Promise} deps.refreshArchiveBadges
 * @param {() => void} deps.onShareRevoked  clear the issued link on screen
 */
export function buildMusicAdminWriteTools({
  currentSession, writeApi, isCurrent, tracks, loading, meta,
  loadTracks, refreshArchiveBadges, onShareRevoked,
}) {
  const failure = (err, what) => ({
    error: err instanceof SessionChangedError
      ? SESSION_CHANGED
      : `Could not ${what}: ${err.message || String(err)}`,
  })
  const refused = (res, what) => ({ error: `Could not ${what}: ${res.error || 'unknown error'}` })

  // Find a loaded song by file name; { track } or { error }.
  const findSong = (input) => {
    if (loading.value) {
      return { error: 'The song list is still loading. Try again in a moment.' }
    }
    const file = typeof input.file === 'string' ? input.file.trim() : ''
    if (!file) {
      return { error: 'file is required.' }
    }
    const track = tracks.value.find((t) => t.file === file)
    return track ? { track } : { error: `No song with file ${file}.` }
  }

  // Run one write and the screen's refresh after it. The refresh and
  // the result happen only while the session is the one that started.
  const run = async (input, what, body, refresh) => {
    const session = currentSession()
    if (!session) {
      return { error: NOT_SIGNED_IN }
    }
    const prepared = body(input, session)
    if (prepared.error) {
      return prepared
    }
    try {
      const res = await writeApi(session, prepared.body)
      await refresh(res, prepared)
      if (!isCurrent(session)) {
        return { error: SESSION_CHANGED }
      }
      return res.ok ? prepared.result(res) : refused(res, what)
    } catch (err) {
      return failure(err, what)
    }
  }

  const reloadIfOk = (res) => (res.ok ? loadTracks() : undefined)
  const rowBody = (action, extra = {}) => (input) => {
    const found = findSong(input)
    if (found.error) {
      return found
    }
    const { row, file } = found.track
    return {
      body: { action, row, file },
      result: (res) => ({ ok: true, file, ...extra, ...(res.steps ? { steps: res.steps, steps_label: publishStepsLabel(res.steps) } : {}) }),
    }
  }
  const tool = (name, description, inputSchema, annotations, what, body, refresh) => ({
    name,
    description,
    inputSchema: { type: 'object', additionalProperties: false, properties: {}, ...inputSchema },
    annotations: { readOnlyHint: false, ...annotations },
    execute: (input = {}) => run(input, what, body, refresh),
  })

  return [
    tool(
      'add_song',
      'Add a song row to the music-db sheet (the 登録 form, without an MP3 upload). With published: true the song can show on the public Songs of Kawaguchi site right away.',
      {
        properties: {
          file: { type: 'string', description: 'File name: a romaji slug plus ".mp3", e.g. "night-walk-kawaguchi.mp3".' },
          ...songFields,
        },
        required: ['file', 'title'],
      },
      {},
      'add the song',
      (input) => {
        const file = typeof input.file === 'string' ? input.file.trim() : ''
        if (!isValidTrackFile(file)) {
          return { error: 'file must be a romaji slug plus ".mp3", e.g. "night-walk-kawaguchi.mp3".' }
        }
        if (typeof input.title !== 'string' || !input.title.trim()) {
          return { error: 'title is required.' }
        }
        const { fields, error } = songFieldsFrom(input)
        if (error) {
          return { error }
        }
        return {
          body: { action: 'create_track', track: trackPayload({ ...formFromTrack(null), ...fields, file }) },
          result: (res) => ({ ok: true, file, row: res.row ?? null }),
        }
      },
      reloadIfOk,
    ),
    tool(
      'update_song',
      'Change a song\'s fields in the music-db sheet (the edit form). Fields you leave out stay as they are; the file name cannot change. Edits to a public song show on the public site.',
      { properties: { file: fileField, ...songFields }, required: ['file'] },
      {},
      'update the song',
      (input) => {
        const found = findSong(input)
        if (found.error) {
          return found
        }
        const { fields, error } = songFieldsFrom(input)
        if (error) {
          return { error }
        }
        const changed = Object.keys(fields)
        if (!changed.length) {
          return { error: 'Give at least one field to change.' }
        }
        const { row, file } = found.track
        return {
          body: { action: 'update_track', row, file, track: trackPayload({ ...formFromTrack(found.track), ...fields }) },
          result: () => ({ ok: true, file, changed }),
        }
      },
      reloadIfOk,
    ),
    tool(
      'delete_song',
      'Delete a song\'s row from the music-db sheet, so it leaves the list (and the public site if it was public). The MP3 in Drive and the Internet Archive item stay. This cannot be undone here. The page asks before deleting, so confirm must be true.',
      {
        properties: {
          file: fileField,
          confirm: { type: 'boolean', description: 'Must be true: you confirm deleting this song.' },
        },
        required: ['file', 'confirm'],
      },
      { destructiveHint: true },
      'delete the song',
      (input) => (input.confirm === true
        ? rowBody('delete_track', { deleted: true })(input)
        : { error: 'Deleting needs confirm: true (the page asks before deleting).' }),
      // Like the page: re-read the list whatever the outcome.
      () => loadTracks(),
    ),
    tool(
      'publish_song',
      'Publish a song (the list\'s 公開する): music-gas marks it public in the sheet, uploads the MP3 to the Internet Archive and rebuilds the public article. This publishes to public sites; the Internet Archive upload is not removed by unpublishing.',
      { properties: { file: fileField }, required: ['file'] },
      { destructiveHint: true, openWorldHint: true },
      'publish the song',
      rowBody('publish_track', { published: true }),
      async () => {
        await loadTracks()
        await refreshArchiveBadges()
      },
    ),
    tool(
      'unpublish_song',
      'Unpublish a song (the list\'s 公開をやめる): music-gas clears its public flag and rebuilds the public article without it. This changes the public site.',
      { properties: { file: fileField }, required: ['file'] },
      { openWorldHint: true },
      'unpublish the song',
      rowBody('unpublish_track', { published: false }),
      () => loadTracks(),
    ),
    tool(
      'update_article_settings',
      'Save the article settings (tags, Suno profile URL, intro, outro). Fields you leave out stay as they are. They show on the public article when it is rebuilt (regenerate_article or publishing a song).',
      {
        properties: {
          tags: { type: 'string', description: 'Tags.' },
          suno_profile: { type: 'string', description: 'Suno profile URL ("" to clear).' },
          intro: { type: 'string', description: 'Intro text.' },
          outro: { type: 'string', description: 'Outro text.' },
        },
      },
      {},
      'save the article settings',
      (input) => {
        const next = {}
        for (const key of META_FIELDS) {
          next[key] = meta.value[key] || ''
          if (input[key] !== undefined) {
            if (typeof input[key] !== 'string') {
              return { error: `${key} must be a string.` }
            }
            next[key] = input[key]
          }
        }
        const changed = META_FIELDS.filter((key) => input[key] !== undefined)
        if (!changed.length) {
          return { error: 'Give at least one of tags, suno_profile, intro or outro.' }
        }
        if (next.suno_profile && !/^https?:\/\/\S+$/.test(next.suno_profile.trim())) {
          return { error: 'suno_profile must be an http(s) URL, or "" to clear it.' }
        }
        return {
          body: { action: 'update_meta', meta: next },
          result: () => ({ ok: true, changed }),
          next,
        }
      },
      // Like the page: on success the screen's settings take the saved values.
      (res, prepared) => {
        if (res.ok) {
          meta.value = { ...meta.value, ...prepared.next }
        }
      },
    ),
    tool(
      'regenerate_article',
      'Rebuild the public Songs of Kawaguchi article from the sheet and the article settings (記事を再生成). This changes the public article and replaces the previous text.',
      {},
      { destructiveHint: true, openWorldHint: true },
      'rebuild the article',
      () => ({
        body: { action: 'regenerate_article' },
        result: (res) => ({ ok: true, paragraphs: res.paragraphs ?? null }),
      }),
      () => undefined,
    ),
    tool(
      'revoke_share_link',
      'Revoke the temporary share link (今すぐ無効化する), so anyone holding it loses access. Only the signed-in owner can do this. It cannot be undone; a new link must be issued on the page.',
      {},
      { destructiveHint: true },
      'revoke the share link',
      (input, session) => (session.share
        ? { error: 'Only the signed-in owner can revoke the share link.' }
        : { body: { action: 'revoke_share' }, result: () => ({ ok: true, revoked: true }) }),
      (res) => (res.ok ? onShareRevoked() : undefined),
    ),
  ]
}
