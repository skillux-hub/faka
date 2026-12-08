"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, clearToken, getToken, setToken } from "./api";

export type AdminProfile = {
  id: string;
  username: string;
  displayName: string;
  role: { id: string; code: string; name: string };
  permissions: string[];
};

type SessionValue = {
  profile: AdminProfile | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<AdminProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setProfile(null);
      setLoading(false);
      return;
    }
    try {
      setProfile(await api<AdminProfile>("/admin/api/auth/me"));
    } catch {
      clearToken();
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function login(username: string, password: string) {
    const result = await api<{ token: string; admin: AdminProfile }>("/admin/api/auth/login", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ username, password }),
    });
    setToken(result.token);
    setProfile(result.admin);
  }

  async function logout() {
    try {
      await api("/admin/api/auth/logout", { method: "POST" });
    } catch {
      clearToken();
    }
    clearToken();
    setProfile(null);
  }

  return <SessionContext.Provider value={{ profile, loading, login, logout }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("缺少会话");
  return value;
}
