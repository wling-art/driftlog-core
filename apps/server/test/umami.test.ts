import { expect, test } from "bun:test"

// env 在模块作用域读取，所以放进子进程里发
test("服务端事件按 Umami 的 /api/send 格式发出，访客信息在 payload 里", async () => {
  const got = Promise.withResolvers<{ path: string; ua: string | null; body: unknown }>()
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      got.resolve({
        path: new URL(req.url).pathname,
        ua: req.headers.get("user-agent"),
        body: await req.json(),
      })
      return new Response("ok")
    },
  })
  const script = `const { trackServer } = await import(${JSON.stringify(require.resolve("../src/lib/umami"))})
    trackServer("like", { ip: "1.2.3.4", userAgent: "Visitor/1" }, { id: 7 })
    await Bun.sleep(2000)`
  const proc = Bun.spawn(["bun", "-e", script], {
    env: { PATH: Bun.env.PATH!, UMAMI_URL: `http://localhost:${server.port}`, UMAMI_WEBSITE_ID: "site-1" },
    stdout: "ignore",
    stderr: "ignore",
  })
  try {
    const r = await got.promise
    expect(r.path).toBe("/api/send")
    expect(r.ua).toStartWith("Mozilla/5.0")
    expect(r.body).toEqual({
      type: "event",
      payload: { website: "site-1", name: "like", data: { id: 7 }, ip: "1.2.3.4", userAgent: "Visitor/1" },
    })
  } finally {
    proc.kill()
    await server.stop(true)
  }
})
