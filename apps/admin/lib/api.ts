const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3001";
const storageKey = "faka-admin-session";

export function getToken() {
  if (typeof window === "undefined") return "";
  return sessionStorage.getItem(storageKey) ?? "";
}

export function setToken(token: string) {
  sessionStorage.setItem(storageKey, token);
}

export function clearToken() {
  sessionStorage.removeItem(storageKey);
}

export async function api<T>(path: string, options?: RequestInit & { auth?: boolean }): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body) headers.set("content-type", "application/json");
  if (options?.auth !== false) {
    const token = getToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${apiUrl}${path}`, { ...options, headers });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (response.status === 401 && options?.auth !== false) {
    clearToken();
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      window.location.assign("/login");
    }
  }
  if (!response.ok) throw new Error(body.error || "请求失败");
  return body as T;
}

export function formatTime(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

export function yuan(fen: number) {
  return (fen / 100).toFixed(2);
}
