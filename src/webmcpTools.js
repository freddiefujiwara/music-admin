// WebMCP tools for music-admin: read-only views of what the song list
// and the article settings tab already show. Nothing here adds, edits,
// deletes, uploads or publishes a song, or changes the article.
//
// The tools read the library state the page already loaded through
// its own list_tracks / check_archive calls (useTrackLibrary), so they
// make no extra requests and never see the session or share token.
import { archiveUrl } from './constants/app.js'
import { archiveBadge, formatDuration } from './utils/tracks.js'

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100
const MAX_TEXT = 2000

const limitSchema = {
  type: 'integer',
  minimum: 1,
  maximum: MAX_LIMIT,
  default: DEFAULT_LIMIT,
  description: `Maximum number of songs to return (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}).`,
}

export function clampLimit(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) {
    return DEFAULT_LIMIT
  }
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(n)))
}

export function trimText(value, max = MAX_TEXT) {
  const chars = [...(typeof value === 'string' ? value : '')]
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('')
}

const text = (value) => (value === undefined || value === null ? '' : String(value))

/**
 * Build the music-admin WebMCP tools from the page's reactive state.
 * @param {object} state  refs from useMusicAdmin: phase, loading, tracks, meta, archive
 */
export function buildMusicAdminTools({ phase, loading, tracks, meta, archive }) {
  // { error } while the page cannot show the data yet; null when ready.
  const notReady = () => {
    if (phase.value !== 'ready') {
      return { error: 'Not signed in. Sign in on the music-admin page (or open a share link) first.' }
    }
    if (loading.value) {
      return { error: 'The song list is still loading. Try again in a moment.' }
    }
    return null
  }

  const summary = (track) => ({
    row: track.row ?? null,
    file: text(track.file),
    title: text(track.title),
    published: Boolean(track.published),
    published_at: text(track.publishedAt),
    duration: formatDuration(track.durationSec),
    sort: track.sort ?? null,
    archive: archiveBadge(archive.value[track.file]),
  })

  return [
    {
      name: 'list_songs',
      description:
        'List the Songs of Kawaguchi in the music-db sheet (unpublished ones included): file, title, public or not, date, length, and whether the MP3 is on the Internet Archive (ok / missing / unknown).',
      inputSchema: {
        type: 'object',
        properties: {
          limit: limitSchema,
          published: {
            type: 'string',
            enum: ['all', 'published', 'unpublished'],
            default: 'all',
            description: 'Filter by public status.',
          },
          query: {
            type: 'string',
            maxLength: 100,
            description: 'Optional text to match in the title or file name (case-insensitive).',
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async execute(input = {}) {
        const blocked = notReady()
        if (blocked) {
          return blocked
        }
        let list = tracks.value
        if (input.published === 'published') {
          list = list.filter((t) => t.published)
        } else if (input.published === 'unpublished') {
          list = list.filter((t) => !t.published)
        }
        const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : ''
        if (query) {
          list = list.filter((t) =>
            `${text(t.title)} ${text(t.file)}`.toLowerCase().includes(query),
          )
        }
        return {
          total: list.length,
          songs: list.slice(0, clampLimit(input.limit)).map(summary),
        }
      },
    },
    {
      name: 'get_song',
      description:
        'Get one song by its file name: title, description, lyrics, Suno / YouTube / Instagram links, date, length, public status and Internet Archive status.',
      inputSchema: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            minLength: 1,
            description: 'The song file name from list_songs, e.g. "kawaguchi-blues.mp3".',
          },
        },
        required: ['file'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async execute(input = {}) {
        const blocked = notReady()
        if (blocked) {
          return blocked
        }
        const file = typeof input.file === 'string' ? input.file.trim() : ''
        if (!file) {
          return { error: 'file is required.' }
        }
        const track = tracks.value.find((t) => t.file === file)
        if (!track) {
          return { error: `No song with file ${file}.` }
        }
        const state = archiveBadge(archive.value[track.file])
        return {
          ...summary(track),
          description: trimText(track.description),
          lyrics: trimText(track.lyrics),
          suno: text(track.suno),
          youtube: text(track.youtube),
          instagram: text(track.instagram),
          archive_url: state === 'ok' ? archiveUrl(track.file) : null,
        }
      },
    },
    {
      name: 'get_article_settings',
      description:
        'Get the article settings used to build the Songs of Kawaguchi article: tags, Suno profile URL, intro and outro text.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
      async execute() {
        const blocked = notReady()
        if (blocked) {
          return blocked
        }
        const m = meta.value
        return {
          tags: text(m.tags),
          suno_profile: text(m.suno_profile),
          intro: trimText(m.intro),
          outro: trimText(m.outro),
        }
      },
    },
  ]
}
