import { ref } from 'vue'

// Owns the track collection, archive badges and post-mutation refresh policies.
export function useTrackLibrary({ api, apiRead }) {
  const tracks = ref([])
  const meta = ref({})
  const archive = ref({}) // file -> { exists, size? } from check_archive
  const loading = ref(false)
  const listStatus = ref('')

  // Load the full track list (unpublished rows included) and the
  // article meta. IA badges are refreshed separately so a slow
  // archive.org cannot hold up the list itself.
  const loadTracks = async () => {
    loading.value = true
    listStatus.value = ''
    try {
      const res = await apiRead({ action: 'list_tracks' })
      if (!res.ok) {
        listStatus.value = res.error || '読み込みに失敗しました'
        return res
      }
      // A deformed payload (list of the wrong shape, entries that
      // are not rows, a non-object meta) lands on the sane empty
      // state instead of breaking the list rendering.
      tracks.value = Array.isArray(res.tracks)
        ? res.tracks.filter(
            (entry) => entry && typeof entry === 'object' && !Array.isArray(entry),
          )
        : []
      meta.value =
        res.meta && typeof res.meta === 'object' && !Array.isArray(res.meta)
          ? res.meta
          : {}
      listStatus.value = `${tracks.value.length}曲`
      return res
    } catch (err) {
      listStatus.value = '読み込みに失敗しました'
      return { ok: false, error: String(err) }
    } finally {
      loading.value = false
    }
  }

  // Ask the API which of the listed files actually exist on
  // Internet Archive, for the list's IA badges. Best-effort: a
  // failed check leaves the badge at 未確認.
  const refreshArchiveBadges = async () => {
    const results = {}
    for (const track of tracks.value) {
      if (!track.file) {
        // No file, nothing to check; keying a badge by an undefined
        // file would leak a bogus entry into the badge map.
        continue
      }
      try {
        const res = await apiRead({ action: 'check_archive', file: track.file })
        if (res.ok) {
          results[track.file] = { exists: Boolean(res.exists), size: res.size }
        }
      } catch {
        // Leave this file unchecked.
      }
    }
    archive.value = { ...archive.value, ...results }
    return results
  }

  const reload = async () => {
    await loadTracks()
    await refreshArchiveBadges()
  }

  const createTrack = async (payload) => {
    const res = await api({ action: 'create_track', track: payload })
    if (res.ok) {
      await loadTracks()
    }
    return res
  }

  const updateTrack = async (row, file, payload) => {
    const res = await api({ action: 'update_track', row, file, track: payload })
    if (res.ok) {
      await loadTracks()
    }
    return res
  }

  // After a delete the list is always re-read, whatever the
  // outcome, so the screen matches the sheet even when the
  // delete itself failed partway.
  const deleteTrack = async (row, file) => {
    const res = await api({ action: 'delete_track', row, file })
    await loadTracks()
    return res
  }

  const updateMeta = async (nextMeta) => {
    const res = await api({ action: 'update_meta', meta: nextMeta })
    if (res.ok) {
      meta.value = { ...meta.value, ...nextMeta }
    }
    return res
  }

  const uploadMp3 = async (fileName, dataBase64) =>
    api({ action: 'upload_mp3', file_name: fileName, data_base64: dataBase64 })

  // Publish and unpublish return per-step results; the list and
  // the IA badges are refreshed afterwards either way.
  const publishTrack = async (row, file) => {
    const res = await api({ action: 'publish_track', row, file })
    await loadTracks()
    await refreshArchiveBadges()
    return res
  }

  const unpublishTrack = async (row, file) => {
    const res = await api({ action: 'unpublish_track', row, file })
    await loadTracks()
    return res
  }

  const regenerateArticle = async () => api({ action: 'regenerate_article' })

  return {
    tracks, meta, archive, loading, listStatus,
    loadTracks, refreshArchiveBadges, reload,
    createTrack, updateTrack, deleteTrack, updateMeta, uploadMp3,
    publishTrack, unpublishTrack, regenerateArticle,
  }
}
