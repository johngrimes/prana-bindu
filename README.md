# prana-bindu

A single-user, mobile-first task manager with projects, tags, perspectives, Forecast, Review, a custom perspective editor, repeating items and search. It also has:

- a JSON **REST API** with an OpenAPI 3.1 description,
- an **MCP server** (streamable HTTP and stdio) so AI assistants can read and manage your tasks,
- a one-way **importer** for OmniFocus `.ofocus` backups,
- a native **iOS app** for iPhone and iPad, with a Forecast widget, an Add to Inbox action for Siri, a share extension and an Apple Watch app,
- a **Scriptable widget** for the iOS home screen, for people who don't install the app,
- **Mail Drop**: email a secret address to add an inbox item (needs a Fastmail account).

One Node process serves the web app, the API (`/api/v1`) and MCP (`/mcp`). Data lives in SQLite; attachments go to the local filesystem or to any S3-compatible object store. Sign-in is handled by an OAuth 2.0 / OpenID Connect server that you run, such as [Signet](https://github.com/aehrc/signet): see [Sign-in](#sign-in).

Specification: [`docs/spec.md`](docs/spec.md). Architecture: [`docs/plan.md`](docs/plan.md).

## Quick start

Requires Node.js 22.12 or later.

```sh
npm install
npx tsx test/fake-idp.ts --port 4999 &    # test-only sign-in server: signs in user-1, no password
export PRANA_ORIGIN=http://localhost:5173 PRANA_OIDC_ISSUER=http://localhost:4999 \
  PRANA_OIDC_CLIENT_ID=prana-web PRANA_OIDC_CLIENT_SECRET=prana-web-secret \
  PRANA_OIDC_PUBLIC_CLIENT_ID=prana-native PRANA_OIDC_ALLOWED_SUBJECTS=user-1
npm run dev                         # API on :3000 (tsx watch) + Vite on :5173 (proxies /api, /mcp and /.well-known)
```

Open `http://localhost:5173`. `PRANA_ORIGIN` is the Vite port so that the sign-in server sends the browser back there. `test/fake-idp.ts` is for development and tests only; use a real sign-in server anywhere else.

### Production build

```sh
npm run build                       # dist/web (SPA) + dist/server (server + CLI)
npm start                           # = node dist/server/cli/main.js serve
```

`npm link` (or a global install) puts the `prana-bindu` command on your `PATH`.

### Docker

```sh
docker build -t prana-bindu .
docker run -d --name prana-bindu -p 3000:3000 -v prana-data:/data \
  -e PRANA_ORIGIN=https://tasks.example.com \
  -e PRANA_OIDC_ISSUER=https://signet.example.com -e PRANA_OIDC_CLIENT_ID=prana-web \
  -e PRANA_OIDC_CLIENT_SECRET=… -e PRANA_OIDC_PUBLIC_CLIENT_ID=prana-native \
  -e PRANA_OIDC_ALLOWED_SUBJECTS=… prana-bindu
```

The image runs `prana-bindu serve` as a non-root user. The database (and fs-driver attachments) live in the `/data` volume. Run it behind a TLS-terminating reverse proxy.

### Kubernetes

A Helm chart is in [`helm/prana-bindu`](helm/prana-bindu/README.md).

## Configuration

Everything is configured with environment variables (see [`.env.example`](.env.example)). Invalid values stop the process with a list of the problems.

| Variable | Default | Meaning |
|---|---|---|
| `PRANA_DATA_DIR` | `./data` | SQLite database `prana.db`, plus `blobs/` for the fs driver |
| `PRANA_PORT` | `3000` | HTTP port |
| `PRANA_ORIGIN` | `http://localhost:<port>` | Public origin. The sign-in redirect URI and the audience of access tokens are built from it. Cookies are `Secure` when the origin is `https` |
| `PRANA_OIDC_ISSUER` | — | Issuer URL of the [sign-in server](#sign-in), exactly as it appears in its tokens. Required by `serve` |
| `PRANA_OIDC_CLIENT_ID` / `PRANA_OIDC_CLIENT_SECRET` | — | The web app's confidential client at the sign-in server. Required by `serve` |
| `PRANA_OIDC_ALLOWED_SUBJECTS` | — | Comma-separated `sub` values of the accounts allowed in. Required by `serve` |
| `PRANA_OIDC_PUBLIC_CLIENT_ID` | — | Public client the iOS app and the Scriptable widget sign in with. Without it, they can't sign in |
| `PRANA_TIMEZONE` | server's zone | Default for the `timeZone` setting (IANA name, e.g. `Europe/London`) |
| `PRANA_BLOB_DRIVER` | `fs` | Attachment storage: `fs` or `s3` |
| `PRANA_S3_ENDPOINT` | — | S3 endpoint URL (required for `s3`) |
| `PRANA_S3_REGION` | — | Region (required for `s3`) |
| `PRANA_S3_BUCKET` | — | Bucket (required for `s3`) |
| `PRANA_S3_ACCESS_KEY_ID` / `PRANA_S3_SECRET_ACCESS_KEY` | — | Credentials (required for `s3`) |
| `PRANA_S3_FORCE_PATH_STYLE` | `true` | Path-style bucket addressing |
| `PRANA_BACKUP_S3_ENDPOINT` | — | S3 endpoint URL for `prana-bindu backup` |
| `PRANA_BACKUP_S3_REGION` | — | Backup bucket region |
| `PRANA_BACKUP_S3_BUCKET` | — | Backup bucket |
| `PRANA_BACKUP_S3_ACCESS_KEY_ID` / `PRANA_BACKUP_S3_SECRET_ACCESS_KEY` | — | Backup credentials. Once any `PRANA_BACKUP_S3_*` variable is set, all five are required |
| `PRANA_BACKUP_S3_FORCE_PATH_STYLE` | `true` | Path-style bucket addressing for backups |
| `PRANA_BACKUP_PREFIX` | `backups/` | Key prefix for backup objects |
| `PRANA_BACKUP_RETENTION_DAYS` | `30` | Delete backups older than this many days after each backup; `0` keeps all |
| `PRANA_MAIL_DROP_FASTMAIL_TOKEN` | — | Fastmail API token for [Mail Drop](#mail-drop). Mail Drop is off unless this and `PRANA_MAIL_DROP_MAILBOX` are set |
| `PRANA_MAIL_DROP_MAILBOX` | — | Name of the Fastmail mailbox whose messages become inbox items |
| `PRANA_MAIL_DROP_SESSION_URL` | `https://api.fastmail.com/jmap/session` | JMAP session URL. Change it only for another JMAP server |

## Sign-in

prana-bindu has no accounts or passwords of its own. An OAuth 2.0 / OpenID Connect server that you run signs you in, for example [Signet](https://github.com/aehrc/signet), Keycloak or Authelia. Passkeys, two-factor sign-in and account recovery are set up there. prana-bindu needs a server that:

- publishes its metadata at `<issuer>/.well-known/openid-configuration` (or `/.well-known/oauth-authorization-server`),
- issues **JWT access tokens** signed with a key from its JWKS, whose audience (`aud`) is `<origin>/mcp` (or `<origin>`; both are accepted).

Every client asks for the resource `<origin>/mcp` (RFC 8707), so a server that issues tokens for one audience only works. With Signet, create an **OAuth / OpenID Connect** endpoint whose audience is `<origin>/mcp`; its issuer, `https://<signet>/t/<tenant>/e/<slug>`, is `PRANA_OIDC_ISSUER`. Then register these clients there:

| Client | Type | Settings |
|---|---|---|
| Web app (`PRANA_OIDC_CLIENT_ID`, `PRANA_OIDC_CLIENT_SECRET`) | Confidential | Redirect URI `<origin>/api/v1/auth/callback`; authorization code grant with PKCE; scope `openid`. If the server has an end-session endpoint, allow the post-logout redirect URI `<origin>/login` |
| Apps (`PRANA_OIDC_PUBLIC_CLIENT_ID`) | Public | Redirect URIs `au.id.grimes.prana-bindu:/oauth/callback` (iOS app) and `scriptable:///run/prana-bindu-forecast` (Scriptable widget); authorization code (PKCE) and refresh token grants; scopes `openid offline_access` |
| Each MCP client, e.g. Claude | Confidential | Only when the server doesn't allow dynamic client registration (Signet allows it only for clients vouched for by a trust anchor). For Claude: redirect URIs `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`; scopes `openid offline_access`, which Signet should also set as the client's default scopes. Enter the client id and secret in the connector's advanced settings |

The apps need refresh tokens. Signet's baseline policy grants `offline_access` to confidential clients only, so add a grant rule to the endpoint's policy that grants it to public clients too. Give each account that may sign in access to the endpoint.

Then set `PRANA_OIDC_ALLOWED_SUBJECTS` to your account's `sub`. If you don't know it, set any value, sign in once, and read it from the server log: `sign-in: The account <sub> is not allowed to use this server`. Anyone else who can sign in at the sign-in server gets "This account is not allowed to use prana-bindu".

Opening prana-bindu while signed out takes you to the sign-in server and back. The browser session lasts 30 days and is extended while you use the app. **Sign out** ends it, then also signs you out at the sign-in server if that server offers it. Removing a `sub` from the allowlist ends that account's sessions at its next request.

## REST API

- Base URL: `<origin>/api/v1`
- OpenAPI 3.1 document: `<origin>/api/v1/openapi.json` (public)
- Errors: `{"error": {"code": "...", "message": "...", "details": ...}}`

Send an access token from the sign-in server, requested with `resource=<origin>/mcp`. `GET /api/v1/auth/config` (public) names the sign-in server, the apps' client id and the resource. A script can use the client credentials grant of a client of its own, if the sign-in server allows it (then add that client's `sub` to `PRANA_OIDC_ALLOWED_SUBJECTS`). On Signet, enable the endpoint's "Client credentials" capability and allow the client the scope it requests:

```sh
TOKEN=$(curl -s -u my-script:secret -d grant_type=client_credentials -d scope=openid \
  -d resource=https://tasks.example.com/mcp https://signet.example.com/t/acme/e/prana-bindu/token | jq -r .access_token)
curl -H "Authorization: Bearer $TOKEN" https://tasks.example.com/api/v1/tasks?inbox=true
```

An invalid or expired token gets 401 with a `WWW-Authenticate: Bearer` challenge; a valid token of an account not on the allowlist gets 403. Browser (cookie) sessions must also send `X-Requested-With: prana-bindu` on unsafe methods (CSRF protection). Bearer requests do not need it.

## MCP server

The tools mirror the REST API: tasks, projects, folders, tags, perspectives, forecast, review, search, attachments, undo/redo and date parsing. See `docs/spec.md` §10.

**Streamable HTTP** at `<origin>/mcp`, for clients that support the MCP authorization spec (Claude on claude.ai, Desktop and mobile, Claude Code, and others). Add `https://tasks.example.com/mcp` as a custom connector. A 401 from `/mcp` points the client at `/.well-known/oauth-protected-resource/mcp`, which names your sign-in server. The client registers itself there (or uses a client you registered by hand; see [Sign-in](#sign-in)), you sign in and approve it at the sign-in server, and it requests tokens for `https://tasks.example.com/mcp`. Disconnect an app by revoking its access at the sign-in server. See `docs/spec.md` §10.1.

```sh
claude mcp add --transport http prana-bindu https://tasks.example.com/mcp   # then /mcp → Authenticate
```

**stdio** runs against the local database with no sign-in (local trust):

```sh
claude mcp add prana-bindu --env PRANA_DATA_DIR=/path/to/data -- prana-bindu mcp
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "prana-bindu": {
      "command": "node",
      "args": ["/path/to/prana-bindu/dist/server/cli/main.js", "mcp"],
      "env": { "PRANA_DATA_DIR": "/path/to/data" }
    }
  }
}
```

With the `s3` blob driver, give the stdio server the same `PRANA_BLOB_DRIVER` and `PRANA_S3_*` variables so that it can read attachment content.

## iOS app

Prana (in [`ios/`](ios)) is a native SwiftUI app for iPhone and iPad with the same features as the web app: every perspective, the outline and inspector, Review, the perspective editor, Quick Entry and Settings. It uses iOS controls and gestures (swipe a row to complete, flag or delete it, long-press for its menu), and an iPad with a hardware keyboard has the web app's keyboard shortcuts. It also includes:

- a **Forecast widget** (medium and large) that works like the [Scriptable widget](#scriptable-widget),
- an **Add to Inbox** action for Siri and the Shortcuts app ("Add to Prana inbox"), which adds what you say, word for word, as an inbox item,
- a **share extension**: share text, a web page, photos or files to Prana to make an inbox item, with the files as attachments,
- an **Apple Watch app**: one screen to dictate or scribble an inbox item, and the same Add to Inbox action.

`prana://` links open the app at the same places as the web app's paths, for example `prana://forecast?day=TODAY` or `prana://inbox?quickEntry=1`. Details: `docs/spec.md` §16.

To sign in, enter your server's address and tap **Sign In**. The app opens your [sign-in server](#sign-in)'s page in a sheet; after you sign in there, it stores the tokens it gets in the iOS Keychain, where the widget, the share extension and Siri also use them. The server needs `PRANA_OIDC_PUBLIC_CLIENT_ID`; without it the app says "This server isn't set up for app sign-in". The app keeps itself signed in by refreshing its tokens. If the sign-in server stops accepting them (for example, you revoked the app's access there), the app returns to the sign-in screen with "Signed out: sign in again", and the widget asks you to sign in.

When a paired Apple Watch has the app, the app signs it in straight after you sign in on the phone. iOS asks once more to open the sign-in page, which usually closes by itself because you are already signed in. The Watch gets its own tokens and refreshes them itself. If that second sign-in fails or you cancel it, the phone stays signed in; use **Settings → Sign In on Apple Watch** to try again. Signing out on the phone also signs out the Watch.

The app only works while it can reach the server, and keeps its data in memory. As in the web app, changes show at once and are sent in the background. A change the server rejects, or that can't be sent within about 5 seconds, is undone with a message (`docs/spec.md` §2).

To build and run it, you need Xcode 26 or later (the app needs iOS 26 and watchOS 26):

1. Open `ios/Prana.xcodeproj`, choose the **Prana** scheme and an iPhone or iPad simulator, and run. Simulator builds need no signing team. The **PranaWatch** scheme runs the Watch app in a watchOS simulator.
2. To run on a device, create `ios/Config/Local.xcconfig` (it is gitignored, and `ios/Config/Base.xcconfig` includes it) with your team:

   ```
   DEVELOPMENT_TEAM = ABCDE12345
   ```

   On a device, the App Group and the shared Keychain group, through which the widget, the share extension and Siri use the app's sign-in, need a signing team. Siri and the Shortcuts app also run the Add to Inbox action only in a signed build. If the bundle identifiers (`au.id.grimes.prana-bindu` and its `.widget`, `.share` and `.watchkitapp` extensions) belong to another team, also set `PRANA_BUNDLE_ID` and `PRANA_APP_GROUP` in that file.

The Watch app is embedded in the iPhone app and installs with it. The [Scriptable widget](#scriptable-widget) below remains available for people who don't install the app.

## Scriptable widget

[`scriptable/prana-bindu-forecast.js`](scriptable/prana-bindu-forecast.js) is an iOS home-screen widget for [Scriptable](https://scriptable.app). It shows a strip of Past, Today, the next four days and Future, with item counts and one dot per due item (red overdue, yellow due soon, grey otherwise), followed by Today's items: 2 in the medium size, 8 in large. Tapping a column opens that day in Forecast, tapping an item opens Today, and the "+" button opens Quick Entry (`/forecast?quickEntry=1`). Details: `docs/spec.md` §13.

The [iOS app](#ios-app) has its own Forecast widget, which needs no Scriptable.

To install the Scriptable widget:

1. Install Scriptable. Copy the script into Scriptable's iCloud Drive folder (`iCloud Drive/Scriptable/`), or create a new script named `prana-bindu-forecast` in the app and paste the file's contents into it.
2. On your sign-in server, add `scriptable:///run/prana-bindu-forecast` as a redirect URI of the public client (`PRANA_OIDC_PUBLIC_CLIENT_ID`). The address contains the script's name: if you name the script something else, register `scriptable:///run/<name>` instead, with the name URL-encoded (a space becomes `%20`). The widget stays signed in only if the sign-in server issues refresh tokens to the public client (the `offline_access` scope); otherwise it signs out when the access token expires.
3. Run the script in Scriptable and enter your server's address (for example `https://tasks.example.com`). Safari opens your sign-in page. After you sign in, Safari asks to open Scriptable; allow it, and the script finishes signing in. It keeps the sign-in in the iOS Keychain, not in the script file. Choose **Preview medium** to see the widget.
4. On the home screen, add a medium or large Scriptable widget, long-press it, choose **Edit Widget**, and set **Script** to `prana-bindu-forecast`.

Run the script in Scriptable again to preview, sign in again, change the server, or remove the settings. The widget refreshes about every 15 minutes (iOS decides when exactly). When the server can't be reached, it shows the last forecast it fetched, with the time it was updated. If the sign-in server stops accepting the widget's sign-in, the widget says "Signed out. Tap to sign in again."; tapping it runs the script so you can sign in again.

## Mail Drop

Anything sent to a secret email address becomes an inbox item. prana-bindu watches one mailbox of a Fastmail account through Fastmail's JMAP API, so the address is a Fastmail alias whose mail a rule files into that mailbox. Details: `docs/spec.md` §14.

Each message becomes one item at the end of the inbox:

- **Name**: the subject, without `Re:`/`Fw:`/`Fwd:` prefixes and security labels such as `[SEC=OFFICIAL]`. Without a subject, the first line of the body.
- **Note**: the text body. HTML-only mail is converted to text.
- **Attachments**: the message's attachments and inline photos, but not images embedded in the HTML such as signature logos.

The message then moves to Fastmail's Trash, marked read. Items from Mail Drop don't take the place of your last change in Undo.

To set it up in Fastmail:

1. Create a folder for Mail Drop, for example `Mail Drop`. Choose a folder of its own: every message in it becomes an item. prana-bindu refuses Inbox, Archive, Trash and the other special folders.
2. Under **Settings → Aliases**, add an alias that is hard to guess, for example `tasks-7fk2q9@yourdomain`. Anyone who knows it can add items to your inbox.
3. Under **Settings → Filters & Rules**, add a rule for mail sent to that alias that moves it to the Mail Drop folder.
4. Under **Settings → Privacy & Security → Manage API tokens**, create a token with **Email** access. Leave **read-only** unticked, because Mail Drop moves processed messages to Trash.
5. Set `PRANA_MAIL_DROP_FASTMAIL_TOKEN` to the token and `PRANA_MAIL_DROP_MAILBOX` to the folder's name, then restart `prana-bindu serve`. The log shows `Mail Drop: watching mailbox "Mail Drop"`.

New mail arrives within seconds through JMAP push; a full check also runs at startup and every 5 minutes. Problems (a rejected token, a missing folder, a failed download) are logged as `Mail Drop: …` lines, and the server keeps running. A message that fails stays in the folder and is retried. If the alias leaks, replace it in Fastmail; prana-bindu needs no change.

## Importing from OmniFocus

```sh
prana-bindu import ~/Backups/OmniFocus.zip          # zip containing a .ofocus package
prana-bindu import ~/Backups/OmniFocus.ofocus       # unzipped package directory
prana-bindu import https://example.com/OmniFocus.zip
```

The import **replaces all task data** (tasks, projects, folders, tags, perspectives, settings, attachments and undo history) in one transaction. Sign-in sessions are kept. It prints entity counts and any warnings. Encrypted packages are rejected. The same import is available as `POST /api/v1/import` (multipart `file`, or JSON `{"url": "..."}`).

## Attachment storage

By default, attachments are stored under `PRANA_DATA_DIR/blobs/` and streamed by the server. To use S3-compatible object storage instead:

```sh
PRANA_BLOB_DRIVER=s3
PRANA_S3_ENDPOINT=https://s3.example.com
PRANA_S3_REGION=us-east-1
PRANA_S3_BUCKET=prana-attachments
PRANA_S3_ACCESS_KEY_ID=…
PRANA_S3_SECRET_ACCESS_KEY=…
```

Downloads redirect to presigned URLs that are valid for 5 minutes. Objects are content-addressed (`blobs/<sha256>`), so identical files are stored once. The bucket can stay private.

## Backups

`prana-bindu backup` uploads a gzipped, consistent snapshot of the database (taken with SQLite's `VACUUM INTO` over a read-only connection, so the server can keep running) to `<PRANA_BACKUP_PREFIX>prana-<UTC timestamp>.db.gz` in an S3-compatible bucket. It then deletes backups under the prefix that are older than `PRANA_BACKUP_RETENTION_DAYS`. It never runs migrations or writes to the database. Attachments are not included.

```sh
PRANA_BACKUP_S3_ENDPOINT=https://s3.example.com
PRANA_BACKUP_S3_REGION=us-east-1
PRANA_BACKUP_S3_BUCKET=prana-backups
PRANA_BACKUP_S3_ACCESS_KEY_ID=…
PRANA_BACKUP_S3_SECRET_ACCESS_KEY=…
prana-bindu backup
# Backed up /data/prana.db (3358720 bytes) to s3://prana-backups/backups/prana-20261031T075711Z.db.gz (986524 bytes gzipped)
```

To restore, stop the server, decompress a backup over `prana.db` and delete `prana.db-wal` and `prana.db-shm`. The Helm chart can run the backup on a schedule; see its [README](helm/prana-bindu/README.md#daily-database-backups).

## Development

```sh
npm run lint
npm run typecheck
npm test                  # Vitest unit + API integration tests (in-memory SQLite)
npm run build && npm run test:e2e    # Playwright, against the fake sign-in server test/fake-idp.ts
npm run widget:preview    # renders the Scriptable widget to test-results/widget/*.png
```

Optional live tests:

- **S3 driver**: set `PRANA_S3_ENDPOINT`, `PRANA_S3_REGION`, `PRANA_S3_BUCKET`, `PRANA_S3_ACCESS_KEY_ID` and `PRANA_S3_SECRET_ACCESS_KEY`, then run `npx vitest run src/storage/s3.test.ts`. The test puts, fetches (including through a presigned URL) and deletes a temporary object.
- **Real backup import**: `PRANA_SAMPLE_OFOCUS=/path/to/OmniFocus.zip npm test`.
- **Database backup**: set `PRANA_BACKUP_S3_ENDPOINT`, `PRANA_BACKUP_S3_REGION`, `PRANA_BACKUP_S3_BUCKET`, `PRANA_BACKUP_S3_ACCESS_KEY_ID` and `PRANA_BACKUP_S3_SECRET_ACCESS_KEY`, then run `npx vitest run src/backup`. The test backs up a temporary database under a random `test/` prefix, checks the upload restores and that only expired backups are pruned, then deletes the prefix.

The schema lives in `src/db/schema.ts`. After changing it, run `npm run db:generate` to generate migrations in `drizzle/`. Migrations are applied when the server starts.

The Scriptable widget's tests (`scriptable/prana-bindu-forecast.test.ts`) run the script against a mock of the Scriptable API (`scriptable/test/scriptable.ts`) whose requests go to an in-memory server and the fake sign-in server (`test/fake-idp.ts`). `npm run widget:preview` renders the same widget tree as HTML and takes screenshots (medium and large, light and dark), using sample data or, with `-- --origin https://tasks.example.com --access-token <token>`, your server. The access token must be one your sign-in server issued for that address; the preview doesn't refresh it. The HTML only approximates WidgetKit's layout, so check changes on a device as well.

The iOS home-screen icon `src/web/public/apple-touch-icon.png` (180×180, opaque) is rendered from `src/web/icons/apple-touch-icon.svg`. After changing the SVG, regenerate it with:

```sh
npx playwright screenshot --viewport-size=180,180 "file://$PWD/src/web/icons/apple-touch-icon.svg" src/web/public/apple-touch-icon.png
```

The iOS app's logic lives in the PranaKit Swift package (`ios/PranaKit`), whose tests (Swift Testing) run on macOS:

```sh
cd ios/PranaKit && swift test
```

The UI tests (`ios/PranaUITests`) drive the app in the iOS simulator against a real server that signs in through the fake sign-in server below. Start both, import the synthetic fixture (as the `ios` CI job does), then pass their addresses to the test runner. Each test gets fresh tokens from the fake sign-in server and launches the app with them, so the sign-in sheet never shows. Without the addresses, the UI tests are skipped.

```sh
npm run build
npx tsx test/fake-idp.ts --port 4999 &
export PRANA_DATA_DIR=/tmp/pb-ui PRANA_PORT=3999 PRANA_OIDC_ISSUER=http://localhost:4999 \
  PRANA_OIDC_CLIENT_ID=prana-web PRANA_OIDC_CLIENT_SECRET=prana-web-secret \
  PRANA_OIDC_PUBLIC_CLIENT_ID=prana-native PRANA_OIDC_ALLOWED_SUBJECTS=user-1
node dist/server/cli/main.js import test/fixtures/synthetic-ofocus.zip
node dist/server/cli/main.js serve &
TEST_RUNNER_PRANA_UITEST_ORIGIN=http://localhost:3999 TEST_RUNNER_PRANA_UITEST_IDP=http://localhost:4999 \
  xcodebuild test -project ios/Prana.xcodeproj -scheme Prana -destination 'platform=iOS Simulator,name=iPhone 17'
```

Tests sign in through `test/fake-idp.ts`, a small OpenID Connect server that stands in for Signet. It signs in one configurable account without a login page, supports PKCE, refresh token rotation and resource indicators (with `--audience`, one audience only, like a Signet endpoint), and mints tokens directly at `POST /test/tokens`.

CI (`.github/workflows/ci.yml`) runs lint, typecheck, unit tests, build, e2e, and a Docker build that starts the image and probes it. Its `ios` job, on macOS, runs the PranaKit tests, builds the app and runs the UI tests against a server started from the build, and builds the Watch app.

On every push to `main`, the `docker` job pushes the image to `ghcr.io/johngrimes/prana-bindu:sha-<commit>`. Once the tests pass, the `chart` job pushes the Helm chart with that image as its default to `oci://ghcr.io/johngrimes/charts/prana-bindu`, versioned `<Chart.yaml version>-main.<run number>`, so a GitOps tool can follow the newest version.

## License

Copyright 2026 John Grimes. Licensed under the [Apache License, Version 2.0](LICENSE); see also [`NOTICE`](NOTICE).

OmniFocus is a trademark of The Omni Group. prana-bindu is an independent project and is not affiliated with, endorsed by or sponsored by The Omni Group.
