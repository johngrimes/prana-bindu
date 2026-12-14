// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: calendar-alt;

/*
 * prana-bindu Forecast widget for Scriptable (https://scriptable.app), medium and large sizes.
 *
 * A strip of Past, Today, the next four days and Future with item counts and one dot per due item, then Today's items.
 * Run the script in the Scriptable app first: it asks for your server and opens your sign-in server's page in Safari
 * (OAuth authorization code with PKCE). After you sign in, the page sends you back to Scriptable, which runs the
 * script again to finish. The tokens are kept in the iOS Keychain. See "Scriptable widget" in the prana-bindu README.
 */

const KEYCHAIN_KEY = "prana-bindu-widget";
/** A sign-in started in Safari: { origin, issuer, state, verifier, clientId, resource, tokenEndpoint, redirectUri, createdAt }. */
const PENDING_KEY = "prana-bindu-widget-sign-in";
const PENDING_TTL_MS = 10 * 60000;
/** Refresh the access token when it expires within this time. */
const EXPIRY_MARGIN_MS = 60000;
const CACHE_FILE = "prana-bindu-widget-cache.json";
/** Today plus the next four days; the API adds the Past and Future columns. */
const DAYS = 5;
const ROWS = { medium: 2, large: 8 };
const MAX_DOTS = 4;
const REFRESH_MINUTES = 15;
const REQUEST_TIMEOUT_SECONDS = 15;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const dynamic = (light, dark, alpha = 1) => Color.dynamic(new Color(light, alpha), new Color(dark, alpha));
const COLORS = {
  background: dynamic("#FFFFFF", "#1C1C1E"),
  text: dynamic("#000000", "#FFFFFF"),
  secondary: dynamic("#6C6C70", "#8E8E93"),
  faint: dynamic("#C7C7CC", "#48484A"),
  highlight: dynamic("#E5E5EA", "#3A3A3C"),
  red: dynamic("#FF3B30", "#FF453A"),
  redSoft: dynamic("#FF3B30", "#FF453A", 0.22),
  yellow: dynamic("#FFCC00", "#FFD60A"),
  yellowSoft: dynamic("#FFCC00", "#FFD60A", 0.22),
  yellowText: dynamic("#946200", "#FFD60A"),
  grey: dynamic("#8E8E93", "#8E8E93"),
  orange: dynamic("#FF9500", "#FF9F0A"),
  accent: dynamic("#007AFF", "#0A84FF"),
  white: dynamic("#FFFFFF", "#FFFFFF"),
};
/** Drawn images can't follow the appearance, so the flag corner uses one orange that suits both. */
const FLAG_CORNER_COLOR = new Color("#FF9F0A");
const DOT_COLORS = { overdue: COLORS.red, dueSoon: COLORS.yellow, due: COLORS.grey };
const SEVERITY = { overdue: 0, dueSoon: 1, due: 2 };

// --- Dates (mirrors src/web/lib/dates.ts so the chips read as in the web app) -------------------------------------

const pad = (n, width = 2) => String(n).padStart(width, "0");

function instantToWall(date, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = {};
  for (const p of fmt.formatToParts(date)) if (p.type !== "literal") parts[p.type] = Number(p.value);
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute };
}

/** Wall time of a stored date value: fixed values (…Z or with an offset) in `timeZone`, floating values as written. */
function toWall(value, timeZone) {
  if (/(Z|[+-]\d{2}:\d{2})$/.test(value)) return instantToWall(new Date(value), timeZone);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!m) return instantToWall(new Date(value), timeZone);
  return { year: +m[1], month: +m[2], day: +m[3], hour: m[4] ? +m[4] : 0, minute: m[5] ? +m[5] : 0 };
}

const dayKeyOf = (w) => `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;

function keyToUtc(key) {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatDayOnly(w, dateFormat) {
  const [yyyy, mm, dd] = [pad(w.year, 4), pad(w.month), pad(w.day)];
  switch (dateFormat) {
    case "dd/MM/yyyy":
      return `${dd}/${mm}/${yyyy}`;
    case "yyyy/MM/dd":
      return `${yyyy}/${mm}/${dd}`;
    case "yyyy-MM-dd":
      return `${yyyy}-${mm}-${dd}`;
    default:
      return `${mm}/${dd}/${yyyy}`;
  }
}

function formatTime(w, use24HourTime) {
  if (use24HourTime) return `${pad(w.hour)}:${pad(w.minute)}`;
  const h = w.hour % 12 === 0 ? 12 : w.hour % 12;
  return `${h}:${pad(w.minute)} ${w.hour < 12 ? "AM" : "PM"}`;
}

/** "Today", "Tomorrow", "Yesterday", a weekday within the coming week, else the date; plus the time unless midnight. */
function chipLabel(value, settings, todayKey) {
  const w = toWall(value, settings.timeZone);
  const diff = Math.round((keyToUtc(dayKeyOf(w)) - keyToUtc(todayKey)) / 86400000);
  let day;
  if (diff === 0) day = "Today";
  else if (diff === 1) day = "Tomorrow";
  else if (diff === -1) day = "Yesterday";
  else if (diff > 1 && diff < 7) day = WEEKDAYS[new Date(keyToUtc(dayKeyOf(w))).getUTCDay()];
  else day = formatDayOnly(w, settings.dateFormat);
  if (w.hour === 0 && w.minute === 0) return day;
  return `${day} ${formatTime(w, settings.use24HourTime)}`;
}

// --- Model: what to draw, computed from GET /forecast and GET /settings ------------------------------------------

/** Status circle state, with the web app's precedence (src/web/components/outline/StatusCircle.tsx). */
function circleState(task) {
  if (task.overdue) return "overdue";
  if (task.dueSoon) return "dueSoon";
  if (task.effectiveFlagged) return "flagged";
  if (task.blocked) return "blocked";
  if (task.repeat) return "repeating";
  if (task.firstAvailable) return "next";
  return "available";
}

const rowTask = (row) => row.task ?? row.project?.task ?? null;

function columnTitle(day) {
  if (day.key === "PAST") return "Past";
  if (day.key === "TODAY") return "Today";
  if (day.key === "FUTURE") return "Future";
  return WEEKDAYS[new Date(keyToUtc(day.date)).getUTCDay()];
}

/** One dot per item that is due in this column (not merely planned there), most urgent first. */
function dueDots(day, timeZone, today, lastDay) {
  const inColumn = (key) => {
    if (day.key === "PAST") return key < today;
    if (day.key === "TODAY") return key <= today;
    if (day.key === "FUTURE") return key > lastDay;
    return key === day.date;
  };
  return day.rows
    .map(rowTask)
    .filter((t) => t && t.effectiveDueDate && inColumn(dayKeyOf(toWall(t.effectiveDueDate, timeZone))))
    .map((t) => (t.overdue ? "overdue" : t.dueSoon ? "dueSoon" : "due"))
    .sort((a, b) => SEVERITY[a] - SEVERITY[b])
    .slice(0, MAX_DOTS);
}

function buildModel(forecast, settings) {
  const today = forecast.today;
  const realDays = forecast.days.filter((d) => d.date);
  const lastDay = realDays.length ? realDays[realDays.length - 1].date : today;
  const columns = forecast.days.map((day) => ({
    key: day.key,
    title: columnTitle(day),
    count: day.count,
    dots: dueDots(day, settings.timeZone, today, lastDay),
  }));
  const todayRows = forecast.days.find((d) => d.key === "TODAY")?.rows ?? [];
  const rows = todayRows
    .filter((r) => rowTask(r))
    .slice(0, Math.max(ROWS.medium, ROWS.large))
    .map((r) => {
      const t = rowTask(r);
      return {
        name: t.name,
        project: r.kind === "project",
        circle: circleState(t),
        flagged: t.effectiveFlagged,
        // A project with remaining actions is always "blocked", so projects dim only when deferred (as in the web app).
        dimmed: r.kind === "project" ? t.deferred : !t.available,
        chip: t.effectiveDueDate
          ? { text: chipLabel(t.effectiveDueDate, settings, today), tone: t.overdue ? "overdue" : t.dueSoon ? "dueSoon" : null }
          : null,
      };
    });
  return { columns, rows };
}

// --- Settings (Keychain), cache and network ----------------------------------------------------------------------

/**
 * The Keychain item: { origin } when signed out, else also { clientId, resource, tokenEndpoint, accessToken,
 * refreshToken, expiresAt }. Tokens are kept nowhere else.
 */
function readSettings() {
  if (!Keychain.contains(KEYCHAIN_KEY)) return null;
  try {
    const s = JSON.parse(Keychain.get(KEYCHAIN_KEY));
    return s && typeof s.origin === "string" ? s : null;
  } catch {
    return null;
  }
}

const signedIn = (settings) => Boolean(settings.accessToken);
const saveSettings = (settings) => Keychain.set(KEYCHAIN_KEY, JSON.stringify(settings));

/** Forgets the tokens but keeps the server, so the widget can say "Signed out" and the sign-in form is filled in. */
function signOut(session) {
  saveSettings({ origin: session.origin });
  const err = new Error("Signed out");
  err.signedOut = true;
  return err;
}

/** An error to show in an alert with this title. */
const problem = (title, message) => Object.assign(new Error(message), { title });

const hostOf = (url) => url.replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "");
const cachePath = () => FileManager.local().joinPath(FileManager.local().documentsDirectory(), CACHE_FILE);

function readCache(origin) {
  const fm = FileManager.local();
  if (!fm.fileExists(cachePath())) return null;
  try {
    const cache = JSON.parse(fm.readString(cachePath()));
    return cache.origin === origin ? cache : null;
  } catch {
    return null;
  }
}

/**
 * Sends a request; `form` becomes an x-www-form-urlencoded body. Returns { status, json }, json being null when the
 * answer isn't JSON (for example a captive portal's login page). A network failure throws "Can't reach <host>".
 */
async function send(url, { method = "GET", headers = {}, form } = {}) {
  const req = new Request(url);
  req.method = method;
  req.headers = { Accept: "application/json", ...headers };
  if (form) {
    req.headers["Content-Type"] = "application/x-www-form-urlencoded";
    req.body = Object.entries(form)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
  }
  req.timeoutInterval = REQUEST_TIMEOUT_SECONDS;
  let text;
  try {
    text = await req.loadString();
  } catch (err) {
    throw problem(`Can't reach ${hostOf(url)}`, err.message);
  }
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON.
  }
  return { status: req.response.statusCode, json };
}

const oauthMessage = (res) => res.json?.error_description ?? res.json?.error ?? `The sign-in server answered HTTP ${res.status}.`;

function applyTokens(session, tokens) {
  session.accessToken = tokens.access_token;
  // Refresh tokens rotate: the server rejects the old one once it has issued a new one.
  if (tokens.refresh_token) session.refreshToken = tokens.refresh_token;
  session.expiresAt = tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null;
}

async function refreshNow(session) {
  if (!session.refreshToken) throw signOut(session);
  const res = await send(session.tokenEndpoint, {
    method: "POST",
    form: { grant_type: "refresh_token", refresh_token: session.refreshToken, client_id: session.clientId, resource: session.resource },
  });
  if (res.status === 200 && res.json?.access_token) {
    applyTokens(session, res.json);
    saveSettings(session);
    return;
  }
  // invalid_grant (the refresh token expired, was revoked or was already used) and other OAuth errors.
  if ((res.status === 400 || res.status === 401) && res.json?.error) throw signOut(session);
  throw new Error(oauthMessage(res));
}

let refreshing = null;
/** Refreshes the tokens unless `stale` was already replaced; concurrent callers share one refresh. */
async function refreshTokens(session, stale) {
  if (session.accessToken !== stale) return;
  refreshing ??= refreshNow(session).finally(() => {
    refreshing = null;
  });
  await refreshing;
}

/** GET /api/v1<path> with the access token, refreshed first when (nearly) expired and once more after a 401. */
async function getJSON(session, path) {
  if (session.expiresAt && Date.now() >= session.expiresAt - EXPIRY_MARGIN_MS) await refreshTokens(session, session.accessToken);
  const get = (token) => send(`${session.origin}/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } });
  let token = session.accessToken;
  let res = await get(token);
  if (res.status === 401) {
    await refreshTokens(session, token);
    token = session.accessToken;
    res = await get(token);
    if (res.status === 401) throw signOut(session);
  }
  if (res.status === 403) {
    const err = new Error("Account not allowed");
    err.forbidden = true;
    throw err;
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`The server answered HTTP ${res.status}.`);
  if (res.json === null) throw new Error("The server's answer wasn't JSON.");
  return res.json;
}

/**
 * Fetches the forecast and caches what the widget draws. On failure, falls back to the cache unless the user was
 * signed out or isn't allowed. Returns { cache, stale } or { error, message }.
 */
async function load(session, now) {
  try {
    const [forecast, settings] = await Promise.all([getJSON(session, `/forecast?days=${DAYS}`), getJSON(session, "/settings")]);
    const { timeZone, dateFormat, use24HourTime } = settings;
    const cache = {
      origin: session.origin,
      fetchedAt: now.toISOString(),
      settings: { timeZone, dateFormat, use24HourTime },
      model: buildModel(forecast, settings),
    };
    FileManager.local().writeString(cachePath(), JSON.stringify(cache));
    return { cache, stale: false };
  } catch (err) {
    if (err.signedOut) return { error: "signedOut" };
    if (err.forbidden) return { error: "forbidden" };
    const cache = readCache(session.origin);
    if (cache) return { cache, stale: true };
    return { error: "unreachable", message: err.message };
  }
}

function updatedNote(cache, now) {
  const { settings } = cache;
  const fetched = instantToWall(new Date(cache.fetchedAt), settings.timeZone);
  const today = dayKeyOf(instantToWall(now, settings.timeZone));
  if (dayKeyOf(fetched) === today) return `Updated ${formatTime(fetched, settings.use24HourTime)}`;
  return `Updated ${chipLabel(cache.fetchedAt, settings, today)}`;
}

// --- Drawing -----------------------------------------------------------------------------------------------------

function centred(parent, add) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.addSpacer();
  add(row);
  row.addSpacer();
  return row;
}

let flagCorner = null;
function flagCornerImage() {
  if (flagCorner) return flagCorner;
  const ctx = new DrawContext();
  ctx.size = new Size(40, 40);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const path = new Path();
  path.move(new Point(0, 0));
  path.addLine(new Point(17, 0));
  path.addLine(new Point(0, 17));
  path.closeSubpath();
  ctx.setFillColor(FLAG_CORNER_COLOR);
  ctx.addPath(path);
  ctx.fillPath();
  flagCorner = ctx.getImage();
  return flagCorner;
}

const RINGS = {
  overdue: { border: COLORS.red, fill: COLORS.redSoft },
  dueSoon: { border: COLORS.yellow, fill: COLORS.yellowSoft },
  flagged: { border: COLORS.orange },
  next: { border: COLORS.text },
  available: { border: COLORS.secondary },
};
/** Projects get square status shapes, as in the web app. */
const SYMBOLS = {
  task: { blocked: "circle.dashed", repeating: "circle.dotted" },
  project: { blocked: "square.dashed", repeating: "square.dotted" },
};

function addStatusCircle(parent, row) {
  const cell = parent.addStack();
  cell.size = new Size(20, 20);
  cell.layoutHorizontally();
  cell.centerAlignContent();
  if (row.flagged) cell.backgroundImage = flagCornerImage();
  cell.addSpacer();
  // SFSymbol.named returns null on iOS versions without the symbol (circle.dotted needs iOS 15, square.dotted iOS 16);
  // draw a plain ring then.
  const name = SYMBOLS[row.project ? "project" : "task"][row.circle];
  const symbol = name ? SFSymbol.named(name) : null;
  if (symbol) {
    const img = cell.addImage(symbol.image);
    img.imageSize = new Size(17, 17);
    img.tintColor = COLORS.secondary;
  } else {
    const ring = RINGS[row.circle] ?? RINGS.available;
    const r = cell.addStack();
    r.size = new Size(15, 15);
    r.cornerRadius = row.project ? 4 : 7.5;
    r.borderWidth = 1.75;
    r.borderColor = ring.border;
    if (ring.fill) r.backgroundColor = ring.fill;
  }
  cell.addSpacer();
}

function addColumn(strip, column, origin) {
  const col = strip.addStack();
  col.layoutVertically();
  col.url = `${origin}/forecast?day=${column.key}`;
  col.setPadding(4, 0, 4, 0);
  col.spacing = 1;
  col.cornerRadius = 10;
  if (column.key === "TODAY") col.backgroundColor = COLORS.highlight;

  centred(col, (r) => {
    const t = r.addText(column.title);
    t.font = Font.mediumSystemFont(13);
    t.textColor = COLORS.secondary;
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.7; // "Future" on the narrowest phones
  });
  centred(col, (r) => {
    const t = r.addText(String(column.count));
    t.font = Font.mediumRoundedSystemFont(24);
    t.textColor = column.count === 0 ? COLORS.faint : COLORS.text;
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.7;
  });
  centred(col, (r) => {
    const dots = r.addStack();
    dots.size = new Size(0, 8);
    dots.spacing = 1;
    for (const kind of column.dots) {
      const d = dots.addText("●");
      d.font = Font.systemFont(7);
      d.textColor = DOT_COLORS[kind];
    }
  });
}

function addRow(list, row, url) {
  const r = list.addStack();
  r.layoutHorizontally();
  r.centerAlignContent();
  r.spacing = 6;
  r.url = url;
  addStatusCircle(r, row);
  const name = r.addText(row.name);
  name.font = Font.systemFont(15);
  name.textColor = row.dimmed ? COLORS.secondary : COLORS.text;
  name.lineLimit = 1;
  r.addSpacer();
  if (row.chip) {
    const chip = r.addStack();
    chip.setPadding(1, 4, 1, 4);
    chip.cornerRadius = 4;
    const tone = row.chip.tone;
    if (tone === "overdue") chip.backgroundColor = COLORS.redSoft;
    if (tone === "dueSoon") chip.backgroundColor = COLORS.yellowSoft;
    const t = chip.addText(row.chip.text);
    t.font = Font.systemFont(12);
    t.textColor = tone === "overdue" ? COLORS.red : tone === "dueSoon" ? COLORS.yellowText : COLORS.secondary;
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.75; // shrink long dates rather than truncate them
  }
}

function addQuickEntryButton(parent, origin) {
  const button = parent.addStack();
  button.size = new Size(30, 30);
  button.cornerRadius = 15;
  button.backgroundColor = COLORS.accent;
  button.url = `${origin}/forecast?quickEntry=1`;
  button.layoutHorizontally();
  button.centerAlignContent();
  button.addSpacer();
  const plus = button.addImage(SFSymbol.named("plus").image);
  plus.imageSize = new Size(14, 14);
  plus.tintColor = COLORS.white;
  button.addSpacer();
}

function newWidget() {
  const w = new ListWidget();
  w.backgroundColor = COLORS.background;
  return w;
}

function messageWidget(text, url) {
  const w = newWidget();
  w.setPadding(14, 16, 14, 16);
  const title = w.addText("prana-bindu");
  title.font = Font.semiboldSystemFont(14);
  title.textColor = COLORS.text;
  w.addSpacer(4);
  const body = w.addText(text);
  body.font = Font.systemFont(13);
  body.textColor = COLORS.secondary;
  if (url) w.url = url;
  return w;
}

function forecastWidget(family, origin, cache, stale, now) {
  const todayUrl = `${origin}/forecast?day=TODAY`;
  const w = newWidget();
  w.setPadding(10, 12, 10, 12);
  w.url = todayUrl;

  const strip = w.addStack();
  strip.layoutHorizontally();
  strip.spacing = 2;
  for (const column of cache.model.columns) addColumn(strip, column, origin);

  w.addSpacer(6);
  const bottom = w.addStack();
  bottom.layoutHorizontally();
  bottom.bottomAlignContent();
  bottom.spacing = 6;
  const list = bottom.addStack();
  list.layoutVertically();
  list.spacing = 3;
  // The "Updated" note takes the place of one row.
  const rows = cache.model.rows.slice(0, ROWS[family] - (stale ? 1 : 0));
  for (const row of rows) addRow(list, row, todayUrl);
  if (cache.model.rows.length === 0) {
    const empty = list.addText("No items");
    empty.font = Font.systemFont(15);
    empty.textColor = COLORS.secondary;
  }
  // The list fills the remaining height, so the note and the "+" button sit at the bottom.
  list.addSpacer();
  if (stale) {
    const note = list.addText(updatedNote(cache, now));
    note.font = Font.systemFont(10);
    note.textColor = COLORS.secondary;
  }
  addQuickEntryButton(bottom, origin);
  return w;
}

const signedOutWidget = () => messageWidget("Signed out. Tap to sign in again.", URLScheme.forRunningScript());

async function buildWidget(family, session) {
  const now = new Date();
  const result = await load(session, now);
  if (result.error === "signedOut") return signedOutWidget();
  if (result.error === "forbidden") {
    return messageWidget(`${hostOf(session.origin)} doesn't allow this account. Tap to sign in with another one.`, URLScheme.forRunningScript());
  }
  if (result.error) return messageWidget(`Can't reach ${hostOf(session.origin)}. ${result.message}`, session.origin);
  return forecastWidget(family, session.origin, result.cache, result.stale, now);
}

async function widgetForFamily(family) {
  let w;
  if (family !== "medium" && family !== "large") w = messageWidget("Use the medium or large widget size.");
  else {
    const settings = readSettings();
    if (!settings) w = messageWidget("Run this script in Scriptable to connect it to your server.", URLScheme.forRunningScript());
    else if (!signedIn(settings)) w = signedOutWidget();
    else w = await buildWidget(family, settings);
  }
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60000);
  return w;
}

// --- In the Scriptable app: settings and previews ------------------------------------------------------------------

async function notify(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("OK");
  await a.presentAlert();
}

// --- Sign-in: authorization code with PKCE, through Safari and back --------------------------------------------------

const rotr = (x, n) => (x >>> n) | (x << (32 - n));
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** SHA-256 of an ASCII string, as bytes. Scriptable has no Web Crypto. */
function sha256(ascii) {
  const bytes = Array.from(ascii, (c) => c.charCodeAt(0));
  const bits = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bits / 2 ** (i * 8)) & 0xff);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (k + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, k].forEach((v, i) => (h[i] = (h[i] + v) | 0));
  }
  return h.flatMap((v) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
}

function base64url(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let j = 0; j < chars; j++) out += alphabet[(n >>> (18 - j * 6)) & 63];
  }
  return out;
}

/** prana-bindu's sign-in settings (GET /api/v1/auth/config), then its sign-in server's metadata. */
async function discover(origin) {
  const host = hostOf(origin);
  const res = await send(`${origin}/api/v1/auth/config`);
  if (res.status === 404 || (res.status === 200 && !res.json?.issuer)) {
    throw problem("Not a prana-bindu server", `${host} didn't answer like a prana-bindu server.`);
  }
  if (res.status !== 200) throw problem(`Can't reach ${host}`, `The server answered HTTP ${res.status}.`);
  const { clientId, resource, scopes } = res.json;
  if (!clientId) throw problem("Sign-in not set up", "This server isn't set up for app sign-in.");
  const issuer = res.json.issuer.replace(/\/+$/, "");
  let meta = null;
  for (const path of ["/.well-known/openid-configuration", "/.well-known/oauth-authorization-server"]) {
    const m = await send(`${issuer}${path}`);
    if (m.status === 200 && m.json?.authorization_endpoint && m.json?.token_endpoint) {
      meta = m.json;
      break;
    }
  }
  if (!meta) throw problem("Sign-in failed", `Can't read the settings of the sign-in server ${hostOf(issuer)}.`);
  const methods = meta.code_challenge_methods_supported;
  if (Array.isArray(methods) && !methods.includes("S256")) {
    throw problem("Sign-in not supported", `The sign-in server ${hostOf(issuer)} doesn't support PKCE with S256.`);
  }
  return {
    issuer: meta.issuer ?? res.json.issuer,
    clientId,
    resource,
    scope: scopes ?? "openid offline_access",
    authorizationEndpoint: meta.authorization_endpoint,
    tokenEndpoint: meta.token_endpoint,
  };
}

/**
 * Starts signing in to `origin`: keeps the pending sign-in in the Keychain and opens the sign-in page in Safari, which
 * sends the browser back to this script (`scriptable:///run/<name>?code=…&state=…`). Returns whether Safari opened.
 */
async function startSignIn(origin) {
  try {
    const idp = await discover(origin);
    const state = UUID.string();
    const verifier = [UUID.string(), UUID.string(), UUID.string()].join("").replace(/-/g, "");
    const redirectUri = `scriptable:///run/${encodeURIComponent(Script.name())}`;
    const query = {
      response_type: "code",
      client_id: idp.clientId,
      redirect_uri: redirectUri,
      scope: idp.scope,
      state,
      code_challenge: base64url(sha256(verifier)),
      code_challenge_method: "S256",
      resource: idp.resource,
    };
    const qs = Object.entries(query)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    const pending = {
      origin,
      issuer: idp.issuer,
      state,
      verifier,
      clientId: idp.clientId,
      resource: idp.resource,
      tokenEndpoint: idp.tokenEndpoint,
      redirectUri,
      createdAt: Date.now(),
    };
    Keychain.set(PENDING_KEY, JSON.stringify(pending));
    Safari.open(`${idp.authorizationEndpoint}${idp.authorizationEndpoint.includes("?") ? "&" : "?"}${qs}`);
    return true;
  } catch (err) {
    await notify(err.title ?? "Sign-in failed", err.message);
    return false;
  }
}

/** Takes the pending sign-in out of the Keychain; each one is used at most once. */
function takePending() {
  if (!Keychain.contains(PENDING_KEY)) return null;
  let pending = null;
  try {
    pending = JSON.parse(Keychain.get(PENDING_KEY));
  } catch {
    // Unreadable: treated as missing.
  }
  Keychain.remove(PENDING_KEY);
  return pending;
}

/** Finishes a sign-in when the sign-in page sends the browser back here. Saves and returns the session, or null. */
async function finishSignIn(query, pending) {
  try {
    if (!pending || query.state !== pending.state || Date.now() - pending.createdAt > PENDING_TTL_MS) {
      throw problem("Sign-in expired", "Sign-in expired, try again.");
    }
    if (query.error === "access_denied") throw problem("Sign-in cancelled", "You cancelled the sign-in.");
    if (query.error) throw problem("Sign-in failed", query.error_description ?? query.error);
    if (query.iss !== undefined && query.iss !== pending.issuer) {
      throw problem("Sign-in failed", "The answer came from a different sign-in server.");
    }
    const { origin } = pending;
    const host = hostOf(origin);
    const res = await send(pending.tokenEndpoint, {
      method: "POST",
      form: {
        grant_type: "authorization_code",
        code: query.code ?? "",
        redirect_uri: pending.redirectUri,
        client_id: pending.clientId,
        code_verifier: pending.verifier,
        resource: pending.resource,
      },
    });
    if (res.status !== 200 || !res.json?.access_token) throw problem("Sign-in failed", oauthMessage(res));
    const session = { origin, clientId: pending.clientId, resource: pending.resource, tokenEndpoint: pending.tokenEndpoint };
    applyTokens(session, res.json);
    const check = await send(`${origin}/api/v1/auth/session`, { headers: { Authorization: `Bearer ${session.accessToken}` } });
    if (check.status === 401) throw problem("Sign-in failed", `${host} didn't accept the sign-in.`);
    if (check.status === 403) throw problem("Account not allowed", `${host} doesn't allow the account you signed in with.`);
    if (check.status < 200 || check.status >= 300) throw problem(`Can't reach ${host}`, `The server answered HTTP ${check.status}.`);
    saveSettings(session);
    return session;
  } catch (err) {
    await notify(err.title ?? "Sign-in failed", err.message);
    return null;
  }
}

/** Asks for the server until the sign-in page opens (true) or the user cancels (false). */
async function promptServer(origin, message) {
  for (;;) {
    const a = new Alert();
    a.title = "Connect to prana-bindu";
    a.message = message;
    a.addTextField("https://tasks.example.com", origin);
    a.addAction("Sign in");
    a.addCancelAction("Cancel");
    if ((await a.presentAlert()) === -1) return false;
    origin = a.textFieldValue(0).trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^/\s?#]+$/i.test(origin)) {
      await notify("Invalid server URL", "Enter the address you open prana-bindu at, such as https://tasks.example.com.");
      continue;
    }
    if (await startSignIn(origin)) return true;
  }
}

const CONNECT_MESSAGE = "Enter the address you open prana-bindu at, then sign in. Safari opens your sign-in page and comes back here.";

async function runInApp() {
  const query = args.queryParameters ?? {};
  const saved = readSettings();
  let session = saved && signedIn(saved) ? saved : null;
  let origin = saved?.origin ?? "";
  if (query.code !== undefined || query.error !== undefined) {
    const pending = takePending();
    if (pending?.origin) origin = pending.origin;
    session = (await finishSignIn(query, pending)) ?? session;
  }
  if (!session) {
    // Either Safari opens the sign-in page, which runs this script again, or the user cancelled.
    await promptServer(origin, saved ? `Signed out of ${hostOf(saved.origin)}. Sign in again to keep the widget up to date.` : CONNECT_MESSAGE);
    return;
  }
  for (;;) {
    const menu = new Alert();
    menu.title = "prana-bindu Forecast";
    menu.message = `Signed in to ${session.origin}.`;
    menu.addAction("Preview medium");
    menu.addAction("Preview large");
    menu.addAction("Sign in again");
    menu.addAction("Change server");
    menu.addDestructiveAction("Remove settings");
    menu.addCancelAction("Done");
    const choice = await menu.presentAlert();
    if (choice === 0) return (await buildWidget("medium", session)).presentMedium();
    if (choice === 1) return (await buildWidget("large", session)).presentLarge();
    if (choice === 2) {
      if (await startSignIn(session.origin)) return;
      continue;
    }
    if (choice === 3) {
      if (await promptServer(session.origin, CONNECT_MESSAGE)) return;
      continue;
    }
    if (choice === 4) {
      Keychain.remove(KEYCHAIN_KEY);
      Keychain.remove(PENDING_KEY);
      if (FileManager.local().fileExists(cachePath())) FileManager.local().remove(cachePath());
    }
    return;
  }
}

if (config.runsInWidget) Script.setWidget(await widgetForFamily(config.widgetFamily));
else await runInApp();
Script.complete();
