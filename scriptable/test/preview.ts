// Renders the widget to PNGs (medium and large, light and dark) without an iPhone:
//
//   npm run widget:preview                                  # sample data (Sat 31 Oct 2026, Brisbane)
//   npm run widget:preview -- --origin https://tasks.example.com --access-token eyJ…   # your server
//
// The access token is one your sign-in server issued for that address (its `aud`); it is not refreshed.
//
// The layout is an approximation of WidgetKit's (see render-html.ts); check the result on a device too.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { openDatabase } from "../../src/db/connection.js";
import { createDomain } from "../../src/domain/index.js";
import { FsBlobStore } from "../../src/storage/fs.js";
import { startFakeIdp } from "../../test/fake-idp.js";
import { seedTypicalDay } from "./fixture.js";
import { renderHtml, WIDGET_SIZES, type Mode } from "./render-html.js";
import { runScript, type Fetch } from "./scriptable.js";
import { mockPrana } from "./server.js";

const { values } = parseArgs({
  options: {
    origin: { type: "string" },
    "access-token": { type: "string" },
    out: { type: "string", default: "test-results/widget" },
  },
});

interface Source {
  origin: string;
  accessToken: string;
  fetch: Fetch;
  now: Date | undefined;
  cleanup: () => Promise<void>;
}

async function sampleServer(): Promise<Source> {
  const origin = "https://tasks.example.com";
  const now = new Date("2026-10-31T04:20:00.000Z");
  const blobDir = mkdtempSync(join(tmpdir(), "pb-widget-"));
  const { db, sqlite } = openDatabase(":memory:");
  const blobStore = new FsBlobStore(blobDir);
  const domain = createDomain({ db, sqlite, blobStore, now: () => now, defaultTimeZone: "Australia/Brisbane" });
  seedTypicalDay(domain);
  const idp = await startFakeIdp();
  const { fetch } = mockPrana({ origin, issuer: idp.issuer, domain, blobStore });
  const { access_token } = await idp.mint({ aud: origin });
  const cleanup = async () => {
    await idp.close();
    rmSync(blobDir, { recursive: true, force: true });
  };
  return { origin, accessToken: access_token, fetch, now, cleanup };
}

const liveFetch: Fetch = async (url, init) => {
  try {
    const res = await fetch(url, init);
    return { status: res.status, body: await res.text() };
  } catch (err) {
    return err as Error;
  }
};

const source: Source =
  values.origin && values["access-token"]
    ? { origin: values.origin.replace(/\/+$/, ""), accessToken: values["access-token"], fetch: liveFetch, now: undefined, cleanup: async () => {} }
    : await sampleServer();

mkdirSync(values.out, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  for (const family of ["medium", "large"] as const) {
    const { widget } = await runScript({
      family,
      fetch: source.fetch,
      now: source.now,
      keychain: new Map([["prana-bindu-widget", JSON.stringify({ origin: source.origin, accessToken: source.accessToken })]]),
    });
    if (!widget) throw new Error("The script did not set a widget");
    for (const mode of ["dark", "light"] as Mode[]) {
      const html = renderHtml(widget, family, mode);
      const base = join(values.out, `${family}-${mode}`);
      writeFileSync(`${base}.html`, html);
      await page.setContent(html);
      await page.locator("body").screenshot({ path: `${base}.png`, omitBackground: false });
      console.log(`${base}.png (${WIDGET_SIZES[family].width}×${WIDGET_SIZES[family].height} pt)`);
    }
  }
} finally {
  await browser.close();
  await source.cleanup();
}
