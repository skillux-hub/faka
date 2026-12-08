"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Save, LockKeyhole } from "lucide-react";
import { customerApi, useCustomer } from "@/lib/customer";
export default function Page() {
  const { user, refresh, setUser } = useCustomer(); const router = useRouter();
  const [message, setMessage] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  async function save(body: unknown) { setBusy(true); setError(""); setMessage(""); try { const result = await customerApi<{ relogin: boolean }>("/api/customer/profile", { method: "POST", body: JSON.stringify(body) }); if (result.relogin) { setUser(null); router.replace("/login?next=/account/settings"); } else { await refresh(); setMessage("账户信息已更新"); } } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  return <>{error && <p role="alert" className="error-note">{error}</p>}{message && <p role="status" className="success-note">{message}</p>}<div className="settings-grid">
    <form className="form-stack" onSubmit={(e) => { e.preventDefault(); void save({ displayName: new FormData(e.currentTarget).get("displayName") }); }}><h2>个人资料</h2><label>用户名<input value={user?.username ?? ""} disabled /></label><label>称呼<input name="displayName" key={user?.displayName} defaultValue={user?.displayName} maxLength={40} required /></label><button className="button secondary" disabled={busy}><Save size={16} />保存资料</button></form>
    <form className="form-stack" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); if (f.get("newPassword") !== f.get("confirm")) { setError("两次输入的密码不一致"); return; } void save({ oldPassword: f.get("oldPassword"), newPassword: f.get("newPassword") }); }}><h2>登录安全</h2><label>当前密码<input name="oldPassword" type="password" autoComplete="current-password" required /></label><label>新密码<input name="newPassword" type="password" minLength={6} maxLength={128} autoComplete="new-password" required /></label><label>确认新密码<input name="confirm" type="password" minLength={6} autoComplete="new-password" required /></label><button className="button secondary" disabled={busy}><LockKeyhole size={16} />更新密码</button></form>
  </div></>;
}
