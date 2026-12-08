"use client";
import { createContext, useContext, useEffect, useState, useCallback } from "react";

type User = { id: string; username: string; displayName: string };
export async function customerApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json", ...options.headers } });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? "请求失败，请稍后再试"), { status: response.status });
  return result;
}
const Context = createContext<{ user: User | null; loading: boolean; refresh: () => Promise<void>; setUser: (user: User | null) => void; logout: () => Promise<void> } | null>(null);
export function CustomerProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { setUser(await customerApi<User>("/api/customer/me")); } catch { setUser(null); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  async function logout() { await customerApi("/api/customer/logout", { method: "POST" }); setUser(null); }
  return <Context.Provider value={{ user, loading, refresh, setUser, logout }}>{children}</Context.Provider>;
}
export function useCustomer() { const value = useContext(Context); if (!value) throw new Error("缺少账户上下文"); return value; }
