"use client";
import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { customerApi, useCustomer } from "@/lib/customer";

function LoginForm() {
  const { user, setUser, loading } = useCustomer();
  const params = useSearchParams();
  const router = useRouter();
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = params.get("next") ?? "/account";
  const destination = next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/account";
  useEffect(() => { if (!loading && user) router.replace(destination); }, [user, loading, router, destination]);
  return <main className="auth-page"><div className="page-intro"><div className="eyebrow">YOUR DIGITAL SPACE</div><h1>{register ? "开启你的账户空间" : "欢迎回来"}</h1><p>{register ? "一处管理卡片与订阅交易。" : "登录，继续你的数字旅程。"}</p></div>
    <form key={String(register)} className="form-stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); const f = new FormData(e.currentTarget); try {
      if (register && f.get("password") !== f.get("confirm")) throw new Error("两次输入的密码不一致");
      const result = await customerApi<{ id: string; username: string; displayName: string }>(`/api/customer/${register ? "register" : "login"}`, { method: "POST", body: JSON.stringify({ username: f.get("username"), password: f.get("password"), ...(register ? { displayName: f.get("displayName") } : {}) }) });
      setUser(result); router.replace(destination);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>
      {register && <label>称呼<input name="displayName" maxLength={40} required autoComplete="nickname" placeholder="我们该如何称呼你" /></label>}
      <label>用户名<input name="username" required minLength={3} maxLength={32} pattern="[a-zA-Z][a-zA-Z0-9_]{2,31}" autoComplete="username" placeholder="字母开头，3–32 位" /></label>
      <label>密码<input name="password" required type="password" minLength={6} maxLength={128} autoComplete={register ? "new-password" : "current-password"} placeholder="至少 6 位" /></label>
      {register && <label>确认密码<input name="confirm" type="password" minLength={6} required autoComplete="new-password" /></label>}
      {error && <p className="error-note" role="alert">{error}</p>}
      <button className="button" disabled={busy || loading}>{busy ? "请稍候..." : register ? "创建账户" : "登录账户"}<ArrowRight size={16} /></button>
    </form>
    <p className="form-note">{register ? "已经有账户？" : "还没有账户？"} <button className="text-link" onClick={() => { setRegister(!register); setError(""); }}>{register ? "去登录" : "创建账户"}</button></p>
  </main>;
}
export default function Page() { return <Suspense><LoginForm /></Suspense>; }
