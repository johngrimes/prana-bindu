import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const web = resolve(process.cwd(), "src/web");
const publicDir = join(web, "public");
const designSystem = join(publicDir, "design-system");

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (entry === "design-system") return [];
    if (statSync(path).isDirectory()) return cssFiles(path);
    return path.endsWith(".css") ? [path] : [];
  });
}

describe("Gambol design system", () => {
  it("ships the unmodified tokens, components and Recursive font as static assets", () => {
    const tokens = readFileSync(join(designSystem, "tokens.css"), "utf8");
    const components = readFileSync(join(designSystem, "components.css"), "utf8");
    expect(tokens).toContain("Gambol design tokens");
    expect(components).toContain("Gambol components");
    expect(existsSync(join(designSystem, "fonts/recursive/recursive-latin-full-normal.woff2"))).toBe(true);
    expect(existsSync(join(designSystem, "fonts/recursive/OFL.txt"))).toBe(true);
  });

  it("index.html loads Gambol before the project stylesheet and preloads Recursive", () => {
    const html = readFileSync(join(web, "index.html"), "utf8");
    const tokens = html.indexOf("/design-system/tokens.css");
    const components = html.indexOf("/design-system/components.css");
    expect(tokens).toBeGreaterThan(-1);
    expect(components).toBeGreaterThan(tokens);
    expect(html).toContain('rel="preload"');
    expect(html).toContain("recursive-latin-full-normal.woff2");
  });

  it("project CSS uses Gambol tokens rather than literal colours or sizes", () => {
    const literal = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|hsl|oklch|oklab)a?\(|\b[0-9.]+(?:px|rem|em)\b/g;
    const failures = cssFiles(web).flatMap((file) => {
      const css = readFileSync(file, "utf8");
      // The sole allowed literal is the Gambol phone breakpoint.
      const scrubbed = css.replace(/@media\s*\(max-width:\s*48rem\)/g, "");
      return Array.from(scrubbed.matchAll(literal), (m) => `${file}: ${m[0]}`);
    });
    expect(failures).toEqual([]);
  });
});
