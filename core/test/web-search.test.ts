import { expect, test } from "bun:test";
import { fetchPage, isPrivateHost, pageText } from "../src/modules/web-search.ts";

test("pages become readable text", () => {
  const p = pageText("<html><head><title> Opening hours </title><style>.a{}</style></head><body><nav>Menu</nav><h1>Library</h1><p>Mon&nbsp;–&nbsp;Fri 9–18</p><script>x()</script></body></html>");
  expect(p.title).toBe("Opening hours");
  expect(p.text).toBe("Library\nMon – Fri 9–18");
  expect(pageText("x".repeat(50), 10).text).toBe("xxxxxxxxxx…");
});

test("addresses inside the home network are refused unless allowed", async () => {
  for (const h of ["localhost", "127.0.0.1", "192.168.0.106", "10.1.2.3", "homeassistant.local", "::1"]) expect(await isPrivateHost(h)).toBe(true);
  expect(await isPrivateHost("8.8.8.8")).toBe(false);
  const srv = Bun.serve({ port: 0, fetch: () => new Response("<title>Hi</title><p>hello</p>", { headers: { "content-type": "text/html" } }) });
  await expect(fetchPage(`http://127.0.0.1:${srv.port}/`, {})).rejects.toThrow("local network");
  expect(await fetchPage(`http://127.0.0.1:${srv.port}/`, { allowPrivate: true })).toMatchObject({ title: "Hi", text: "hello" });
  await expect(fetchPage("file:///etc/passwd", {})).rejects.toThrow("only http");
  srv.stop();
});
