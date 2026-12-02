import { env } from "../env"
import { log } from "./log"

/**
 * 服务端自定义事件（只在服务端能确定的动作：评论、按 IP 去重后的点赞）。
 * 带上访客的 IP 和 UA，否则 Umami 会把所有事件记在 API 服务器头上。
 * 没填 UMAMI_URL / UMAMI_WEBSITE_ID 就不发；发送失败只记日志，不影响请求。
 */
export function trackServer(
  name: string,
  visitor: { ip: string; userAgent: string | null },
  data?: Record<string, string | number | boolean>,
) {
  if (!env.UMAMI_URL || !env.UMAMI_WEBSITE_ID) return
  fetch(`${env.UMAMI_URL}/api/send`, {
    method: "POST",
    // Umami 靠 User-Agent 头过滤机器人，访客的 UA 放在 payload 里
    headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 Umami/Bun" },
    body: JSON.stringify({
      type: "event",
      payload: {
        website: env.UMAMI_WEBSITE_ID,
        name,
        data,
        ip: visitor.ip === "unknown" ? undefined : visitor.ip,
        userAgent: visitor.userAgent ?? undefined,
      },
    }),
    signal: AbortSignal.timeout(5000),
  })
    .then((r) => {
      if (!r.ok) log.warn({ name, status: r.status }, "umami track rejected")
    })
    .catch((err: unknown) => log.warn({ err, name }, "umami track failed"))
}
