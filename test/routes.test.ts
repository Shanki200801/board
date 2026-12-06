import { describe, expect, it } from "vitest";
import { handleFetch } from "../src/routes";
import { testDeps, testEnv } from "./helpers";

describe("routes", () => {
  it("GET /health is ok", async () => {
    const res = await handleFetch(new Request("https://board.test/health"), testEnv(), testDeps());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });
  it("unknown path is 404", async () => {
    expect((await handleFetch(new Request("https://board.test/nope"), testEnv(), testDeps())).status).toBe(404);
  });
});

describe("pwa", () => {
  it("serves the manifest and icons without sign-in, and links them from pages", async () => {
    const get = (p: string) => handleFetch(new Request(`https://board.test${p}`), testEnv(), testDeps());
    const m = await get("/manifest.webmanifest");
    expect(m.status).toBe(200);
    expect(m.headers.get("content-type")).toContain("manifest+json");
    const j = await m.json<{ display: string; icons: { src: string }[] }>();
    expect(j.display).toBe("standalone");
    for (const p of [...j.icons.map((i) => i.src), "/apple-touch-icon.png"]) {
      const r = await get(p);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
      const b = new Uint8Array(await r.arrayBuffer());
      expect([...b.slice(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    }
    const login = await (await get("/login")).text();
    expect(login).toContain('rel="manifest"');
    expect(login).toContain('rel="apple-touch-icon"');
    expect(login).toContain('href="/favicon.svg"');
    expect((await get("/favicon.svg")).headers.get("content-type")).toBe("image/svg+xml");
    expect((await get("/favicon.ico")).headers.get("content-type")).toBe("image/png");
    expect((await get("/icons/nope.png")).status).not.toBe(200);
  });
});
