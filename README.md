# music-admin

Manage the Songs of Kawaguchi (「川口の歌」), a set of songs about Kawaguchi made with Suno. The app uses the music-gas admin API (`doPost`). The `music-db` spreadsheet is the source of truth for song data.

Production: https://freddiefujiwara.com/music-admin/  
Staging: `/music-admin/staging/`

## What you can do

- See all songs, including unpublished songs. Badges show whether a song is public and whether it is on the Internet Archive.
- Add, edit, or delete a song. Delete removes only the spreadsheet row. The MP3 in Drive and the item on the Internet Archive stay in place.
- Upload an MP3 of up to 10 MB. The app saves it in the music folder in Drive. The browser measures its length and stores it in `duration_sec`.
- Choose 「公開する」 (Publish) in the song list. In order, music-gas marks the song as public in the spreadsheet, uploads it to the Internet Archive, and rebuilds the article.
- Edit the article settings (`tags`, `suno_profile`, `intro`, and `outro`) and rebuild the article.
- Create or revoke a temporary share link. It grants the same access as the owner and lasts 30 days.

## WebMCP tools

On browsers that support [WebMCP](https://developer.chrome.com/docs/ai/webmcp) (a Chrome origin trial; it needs the flag or an origin-trial token), the page registers these tools so an AI agent in the browser can use the page without clicking. In other browsers nothing happens (`src/webmcp.js`, `src/webmcpTools.js`, `src/webmcpWriteTools.js`). The tools never return a session token or a share URL.

Read-only (they read the song list the page already loaded and change nothing):

- `list_songs`: all songs (unpublished included) with public status, date, length and Internet Archive status. Filters: public status, title or file text.
- `get_song`: one song by file name, with description, lyrics and links.
- `get_article_settings`: the article's tags, Suno profile, intro and outro.

Write (only while signed in on the page, or opened with a live share link). They send the same music-gas actions as the screen. Right before every request, and again when it answers, the call checks that the session is still the one it started with: the owner session saved on this device, or the share link in the address bar, not expired. After a sign-out, a switch to another link or expiry, the call stops with an error and does not update the screen.

- `add_song`: adds a row (no MP3 upload). With `published: true` the song can show on the public site.
- `update_song`: changes the given fields of a song. Edits to a public song show on the public site.
- `delete_song`: deletes the sheet row (needs `confirm: true`, as the page asks first). The MP3 and the IA item stay.
- `publish_song`: marks the song public, uploads it to the Internet Archive and rebuilds the public article.
- `unpublish_song`: clears the public flag and rebuilds the public article.
- `update_article_settings`: saves tags, Suno profile, intro and outro (used the next time the article is rebuilt).
- `regenerate_article`: rebuilds the public article.
- `revoke_share_link`: revokes the temporary share link (owner only).

## Sign-in

This app uses the same sign-in setup as the other admin sites. Sign in with Google. Music-gas checks the Google ID token against `AVAILABLE_GMAILS` and gives you an owner session that lasts 30 days. It saves session hashes in tabs in `music-db`. The app reads share links from `#share=`.

## Build and choose the API

- Production: Before building, CI replaces the `<API>` placeholder in `src/constants/app.js` with the GitHub secret `API`. The secret holds the production music-gas `/exec` URL.
- Staging: Set `VITE_MUSIC_API` to the staging music-gas `/exec` URL and set `VITE_STAGING=1` in the workflow.
- `npm run build` builds production. `npm run build:staging` builds staging.
- `npm test` runs Vitest. The required coverage is 100%.
- `npm run test:staging` runs the Playwright checks against staging.

## Notes

- Staging uses a separate copy of `music-db` and a separate music folder (`music-staging`). Edits and uploads in staging do not change production.
- Uploads to the Internet Archive need `IA_ACCESS_KEY` and `IA_SECRET_KEY` in the production music-gas Script Properties. If the keys are missing, publishing skips only that upload step and reports the skip.
