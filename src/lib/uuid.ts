/**
 * UUID 生成（零依赖，移动端可用）。
 *
 * 降级链路：
 * 1. `crypto.randomUUID()`（现代运行时）
 * 2. `crypto.getRandomValues()` 自实现 v4（安卓 WebView 常见）
 * 3. 时间戳 + Math.random 兜底（同时打一条诊断）
 *
 * 不使用 `node:crypto` —— FSRS 已有教训：node 内置模块在 app:// 协议下
 * 会被当作网络请求而失败（见《架构设计.md》§2.5）。
 */

export type UuidSource = "randomUUID" | "getRandomValues" | "fallback";

export interface UuidResult {
  value: string;
  source: UuidSource;
}

function formatV4(bytes: Uint8Array): string {
  // 版本位与变体位
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    hex.push(bytes[i].toString(16).padStart(2, "0"));
  }
  return (
    hex.slice(0, 4).join("") +
    "-" +
    hex.slice(4, 6).join("") +
    "-" +
    hex.slice(6, 8).join("") +
    "-" +
    hex.slice(8, 10).join("") +
    "-" +
    hex.slice(10, 16).join("")
  );
}

function randomBytes(length: number): Uint8Array | null {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c || typeof c.getRandomValues !== "function") return null;
  const bytes = new Uint8Array(length);
  c.getRandomValues(bytes);
  return bytes;
}

/** 生成一个 UUID v4，同时返回它走了哪条降级路径。 */
export function generateUuid(): UuidResult {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") {
    return { value: c.randomUUID(), source: "randomUUID" };
  }
  const bytes = randomBytes(16);
  if (bytes) {
    return { value: formatV4(bytes), source: "getRandomValues" };
  }
  const rand = Math.random().toString(16).slice(2, 10);
  const stamp = Date.now().toString(16);
  return {
    value: `${stamp.slice(0, 8)}-${stamp.slice(8, 12)}-4000-8000-${rand}0000`,
    source: "fallback",
  };
}
