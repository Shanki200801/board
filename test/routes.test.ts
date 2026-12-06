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
