import { useMusicSession } from './useMusicSession.js'
import { useTrackLibrary } from './useTrackLibrary.js'

// Keep the page's interface stable while the session and the library
// own their separate state. Successful sign-in reloads the library.
export function useMusicAdmin() {
  const {
    api, apiRead, initFromHash, onCredential, restoreSession, ...session
  } = useMusicSession()
  const library = useTrackLibrary({ api, apiRead })

  return {
    ...session,
    ...library,
    initFromHash: (hash) => initFromHash(hash, library.reload),
    onCredential: (credential) => onCredential(credential, library.reload),
    restoreSession: () => restoreSession(library.reload),
  }
}
