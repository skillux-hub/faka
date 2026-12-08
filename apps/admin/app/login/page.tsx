"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { useSession } from "../../lib/session";

export default function LoginPage() {
  const { profile, loading, login } = useSession();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!loading && profile) router.replace("/");
  }, [loading, profile, router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await login(username, password);
      router.replace("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "登录失败");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="login-card" onSubmit={(event) => void submit(event)}>
      <span className="mark">F</span>
      <h1>登录 Faka</h1>
      <p className="muted">平台管理中心</p>
      <label className="stack">
        用户名
        <input value={username} autoComplete="username" onChange={(event) => setUsername(event.target.value)} required />
      </label>
      <label className="stack">
        密码
        <input
          type="password"
          value={password}
          autoComplete="current-password"
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </label>
      {error ? <p className="error">{error}</p> : null}
      <button type="submit" disabled={pending}>
        {pending ? "正在登录" : "登录"}
      </button>
    </form>
  );
}
