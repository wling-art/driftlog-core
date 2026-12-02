import { expect, spyOn, test } from "bun:test"
import { cached, invalidate, rateLimit } from "../src/lib/redis"

test("cached 命中后不再取值，invalidate 之后重新取", async () => {
  const key = `test:${crypto.randomUUID()}`
  let n = 0
  const load = async () => ++n
  expect(await cached(key, 30, load)).toBe(1)
  expect(await cached(key, 30, load)).toBe(1)
  await invalidate()
  expect(await cached(key, 30, load)).toBe(2)
})

test("cached 不缓存 null", async () => {
  const key = `test:${crypto.randomUUID()}`
  let n = 0
  const load = async () => (++n, null)
  await cached(key, 30, load)
  await cached(key, 30, load)
  expect(n).toBe(2)
})

test("限流：同一窗口内超过上限返回 false，换窗口重新计数", async () => {
  const key = crypto.randomUUID()
  const now = spyOn(Date, "now").mockReturnValue(1_700_000_000_000)
  try {
    const results = []
    for (let i = 0; i < 4; i++) results.push(await rateLimit(key, 3, 60))
    expect(results).toEqual([true, true, true, false])
    now.mockReturnValue(1_700_000_000_000 + 60_000)
    expect(await rateLimit(key, 3, 60)).toBe(true)
  } finally {
    now.mockRestore()
  }
})
