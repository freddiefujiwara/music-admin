import { ref } from 'vue'
import { API_URL } from '../constants/app.js'
import { callApi } from '../api.js'
import { decodeJwtPayload } from '../auth.js'
import { parseShareToken, shareSecondsLeft } from '../share.js'
import {
  loadSavedSessionToken,
  loadSavedSessionEmail,
  saveSessionToken,
  saveSessionEmail,
  clearSavedSession,
} from '../session.js'

const RETRY_DELAYS_MS = [500, 1500]

// Thrown by writeApi when the session is no longer the one a write
// started with (sign-out, another share link, expiry).
export class SessionChangedError extends Error {
  constructor() {
    super('session changed')
    this.name = 'SessionChangedError'
  }
}

// Owns credentials, authenticated requests and sign-in phase transitions.
export function useMusicSession() {
  const phase = ref('boot') // 'boot' | 'gate' | 'ready' | 'share-expired'
  const email = ref('')
  const isShareSession = ref(false)
  const shareExpiresAt = ref('')
  const gateError = ref('')

  let sessionToken = null
  let shareToken = null
  // Bumped whenever the credential changes or ends, so a write can
  // tell that the session it started with is gone.
  let sessionEpoch = 0

  const isShareError = (res) =>
    Boolean(
      shareToken &&
        res &&
        typeof res.error === 'string' &&
        res.error.includes('share session'),
    )

  const isSessionError = (res) =>
    Boolean(sessionToken && res && res.error === 'session expired or invalid')

  const api = async (body) => {
    const res = shareToken
      ? await callApi(API_URL, null, { ...body, share_token: shareToken })
      : await callApi(API_URL, null, { ...body, session_token: sessionToken })
    if (isShareError(res)) {
      sessionEpoch++
      phase.value = 'share-expired'
    } else if (isSessionError(res)) {
      sessionEpoch++
      // The saved owner session is dead (expired or revoked): drop
      // it and return to the sign-in gate, saying why.
      sessionToken = null
      clearSavedSession()
      gateError.value = 'ログインの有効期限が切れました。再度ログインしてください。'
      phase.value = 'gate'
    } else if (res && res._share) {
      shareExpiresAt.value = res._share.expires_at
    }
    return res
  }

  // Reads go through apiRead: when a call fails at the transport
  // level (the fetch rejects, or the response is not JSON — the
  // GAS redirect chain drops out now and then, especially on
  // mobile networks), retry up to twice before surfacing the
  // failure. Business errors ({ ok: false }) are definitive and
  // return at once; mutations are never retried, because a retry
  // could apply a change whose response was lost.
  const apiRead = async (body) => {
    let lastError
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      try {
        return await api(body)
      } catch (err) {
        lastError = err
        if (attempt < RETRY_DELAYS_MS.length) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
        }
      }
    }
    throw lastError
  }


  // Start from a #share= link: the token replaces the sign-in gate.
  const initFromHash = async (hash, reload) => {
    const token = parseShareToken(hash)
    if (!token) {
      return false
    }
    shareToken = token
    sessionEpoch++
    isShareSession.value = true
    phase.value = 'ready'
    await reload()
    return true
  }

  const onCredential = async (credential, reload) => {
    // No client-side authorization gate: music-gas verifies the
    // token and the account, and rejects unauthorized calls
    // server-side.
    try {
      email.value = decodeJwtPayload(credential).email || ''
    } catch {
      email.value = ''
    }
    gateError.value = ''
    // Exchange the (1-hour) ID token for a 30-day owner session
    // and save that, so the next visit restores the session
    // instead of starting at the gate.
    let res
    try {
      res = await callApi(API_URL, credential, { action: 'exchange_session' })
    } catch {
      res = null
    }
    if (!res || !res.ok || !res.session_token) {
      phase.value = 'gate'
      // A forbidden account is told it cannot use the page; every
      // other failure (verification, transport, a response without
      // a session) is a plain sign-in failure.
      gateError.value =
        res &&
        (res.status === 403 ||
          (typeof res.error === 'string' && res.error.includes('forbidden')))
          ? 'このアカウントでは利用できません。'
          : 'ログインに失敗しました。もう一度お試しください。'
      return
    }
    sessionToken = res.session_token
    sessionEpoch++
    saveSessionToken(sessionToken)
    saveSessionEmail(email.value)
    phase.value = 'ready'
    await reload()
  }

  // Restore a saved owner session at boot, without a Google
  // sign-in. Returns false when there is no saved session, or
  // when the saved session turned out to be dead (the load drops
  // back to the gate).
  const restoreSession = async (reload) => {
    const saved = loadSavedSessionToken()
    if (!saved) {
      // Nothing to restore: the boot check ends at the gate.
      phase.value = 'gate'
      return false
    }
    sessionToken = saved
    sessionEpoch++
    email.value = loadSavedSessionEmail()
    phase.value = 'ready'
    await reload()
    return phase.value === 'ready'
  }

  const logout = () => {
    const endingSession = sessionToken
    sessionToken = null
    sessionEpoch++
    clearSavedSession()
    if (endingSession) {
      // Revoke the owner session server-side; local logout
      // proceeds regardless of the outcome.
      callApi(API_URL, null, {
        action: 'revoke_session',
        session_token: endingSession,
      }).catch(() => {})
    }
    email.value = ''
    phase.value = 'gate'
  }

  // The session WebMCP write tools act as, or null when there is none
  // usable: the page must be signed in, an owner session must still be
  // the one saved on this device, and a share link must still be the
  // one in the address bar and not past its known expiry. It carries
  // no token, only which session it is.
  const currentSession = () => {
    if (phase.value !== 'ready') {
      return null
    }
    if (shareToken) {
      const left = shareSecondsLeft(shareExpiresAt.value, Date.now())
      if (parseShareToken(window.location.hash) !== shareToken || left === 0) {
        return null
      }
      return { epoch: sessionEpoch, share: true }
    }
    if (!sessionToken || loadSavedSessionToken() !== sessionToken) {
      return null
    }
    return { epoch: sessionEpoch, share: false }
  }

  const isCurrent = (session) => currentSession()?.epoch === session.epoch

  // One write for a WebMCP tool, through the same api() as the
  // screen: checked right before the request and again when it
  // answers, so a result from an ended session is never used.
  const writeApi = async (session, body) => {
    if (!isCurrent(session)) {
      throw new SessionChangedError()
    }
    const res = await api(body)
    if (!isCurrent(session)) {
      throw new SessionChangedError()
    }
    return res
  }

  const issueShare = async () =>
    callApi(API_URL, null, { action: 'issue_share', session_token: sessionToken })

  const revokeShare = async () =>
    callApi(API_URL, null, { action: 'revoke_share', session_token: sessionToken })

  return {
    phase, email, isShareSession, shareExpiresAt, gateError,
    api, apiRead, initFromHash, onCredential, restoreSession, logout, issueShare, revokeShare,
    currentSession, isCurrent, writeApi,
  }
}
