import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/web/md";

describe("renderMarkdown", () => {
  it("escapes HTML", () => {
    const out = renderMarkdown("<script>alert(1)</script>");
    expect(out).toContain("&lt;script&gt;");
    expect(out).not.toContain("<script");
  });

  it("neutralises hostile inputs", () => {
    expect(renderMarkdown("<img src=x onerror=alert(1)>")).not.toContain("<img");
    const js = renderMarkdown("[x](JaVaScRiPt:alert(1))");
    expect(js).not.toContain("href");
    expect(js).toContain("x");
    const q = renderMarkdown('[x](https://a.b/"onmouseover="alert(1))');
    expect(q).not.toMatch(/"onmouseover/);
    expect(q).not.toMatch(/<a [^>]*\sonmouseover=/);
    expect(renderMarkdown('[x](data:text/html,<script>)')).not.toContain("href");
    expect(renderMarkdown("[<b>x</b>](https://a.b)")).not.toContain("<b>");
    expect(renderMarkdown("[`c`](https://a.b)")).toContain("<code>c</code></a>");
  });

  it("links only http(s)", () => {
    expect(renderMarkdown("[x](https://a.b)")).toBe(
      '<p><a href="https://a.b" rel="noopener noreferrer" target="_blank">x</a></p>',
    );
    const out = renderMarkdown("[x](javascript:alert(1))");
    expect(out).not.toContain("href");
    expect(out).toContain("x");
  });

  it("bold, italic, inline code, lists, paragraphs", () => {
    expect(renderMarkdown("**b** *i* `c`")).toBe("<p><strong>b</strong> <em>i</em> <code>c</code></p>");
    expect(renderMarkdown("- one\n- two")).toBe("<ul><li>one</li><li>two</li></ul>");
    expect(renderMarkdown("a\n\nb")).toBe("<p>a</p><p>b</p>");
    expect(renderMarkdown("a\nb")).toBe("<p>a<br>b</p>");
    expect(renderMarkdown("")).toBe("");
  });

  it("code spans are not formatted inside", () => {
    expect(renderMarkdown("`**x**`")).toBe("<p><code>**x**</code></p>");
  });

  it("pathological input renders fast", () => {
    for (const input of ["[".repeat(20000), "[a](".repeat(5000), "*".repeat(20000)]) {
      const t0 = performance.now();
      renderMarkdown(input);
      expect(performance.now() - t0).toBeLessThan(200);
    }
  });

  it("does not link a URL containing a code span", () => {
    const out = renderMarkdown("[a](https://b.c/`x`)");
    expect(out).not.toMatch(/href="[^"]*<code>/);
    expect(out).not.toContain("href");
  });

  it("rejects non-http hrefs and escapes quotes", () => {
    expect(renderMarkdown("[x](//evil.com)")).not.toContain("href");
    expect(renderMarkdown("[x]( javascript:alert(1))")).not.toContain("href");
    expect(renderMarkdown("[x](https://a.b/it's)")).toContain('href="https://a.b/it&#39;s"');
  });
});
