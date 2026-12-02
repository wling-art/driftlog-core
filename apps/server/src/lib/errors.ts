/** 取错误信息；抛出来的不一定是 Error */
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
