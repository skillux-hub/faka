"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useSession } from "../../lib/session";
import { LayoutDashboard, CreditCard, Wallet, Users, ShieldCheck, ScrollText, ChevronRight, KeyRound, LogOut, Menu, X, Building2, ShoppingCart, ArrowLeftRight } from "lucide-react";

const links = [
  { href: "/", label: "业务概览", icon: LayoutDashboard, group: "业务管理", any: ["dashboard.view", "order.view", "product.view", "inventory.view", "provider.view"] },
  { href: "/treasury/providers", label: "转出账户", icon: Building2, group: "USDT 管理", any: ["provider.view"] },
  { href: "/treasury", label: "转账与到账", icon: Wallet, group: "USDT 管理", any: ["inventory.view"] },
  { href: "/treasury/ledger", label: "USDT 流水", icon: ScrollText, group: "USDT 管理", any: ["inventory.view"] },
  { href: "/payments/providers", label: "支付厂家", icon: Building2, group: "支付管理", any: ["provider.view"] },
  { href: "/payments", label: "支付流水", icon: ArrowLeftRight, group: "支付管理", any: ["order.view"] },
  { href: "/cards/providers", label: "虚拟卡厂家", icon: Building2, group: "虚拟卡管理", any: ["provider.view"] },
  { href: "/cards", label: "虚拟卡库存", icon: CreditCard, group: "虚拟卡管理", any: ["inventory.view"] },
  { href: "/cards/purchases", label: "采购管理", icon: ShoppingCart, group: "虚拟卡管理", any: ["inventory.view"] },
  { href: "/admins", label: "管理员", icon: Users, group: "系统管理", any: ["admin.view"] },
  { href: "/roles", label: "角色权限", icon: ShieldCheck, group: "系统管理", any: ["role.view"] },
  { href: "/logs", label: "操作日志", icon: ScrollText, group: "系统管理", any: ["log.view"] },
];

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { profile, loading, logout } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!loading && !profile) router.replace("/login");
  }, [loading, profile, router]);

  if (loading || !profile) return <main className="content">正在进入…</main>;

  const allowed = links.filter((item) => item.any.some((code) => profile.permissions.includes(code)));

  return (
    <div className="shell">
      <aside className={`nav${menuOpen ? " open" : ""}`} aria-label="主导航">
        <div className="brand">
          <span className="mark">F</span>
          <span>
            <strong>Faka</strong>
            <small>ADMIN CONSOLE</small>
          </span>
        </div>
        {["业务管理", "USDT 管理", "支付管理", "虚拟卡管理", "系统管理"].map((group) => allowed.some((item) => item.group === group) ? <div key={group}>
          <div className="nav-group">{group}</div>
          {allowed.filter((item) => item.group === group).map((item) => <Link key={item.href} href={item.href} aria-current={pathname === item.href ? "page" : undefined} className={pathname === item.href ? "active" : undefined} onClick={() => setMenuOpen(false)}><item.icon size={18} strokeWidth={1.7} />{item.label}</Link>)}
        </div> : null)}
        <div className="nav-footer"><small>Faka · 平台管理中心</small></div>
      </aside>
      <div className="content">
        <header className="top">
          <button type="button" className="ghost icon-button mobile-menu" aria-label="切换导航" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={18} /> : <Menu size={18} />}</button>
          <div className="breadcrumb"><span>工作台</span><ChevronRight size={13} /><strong>{links.find((item) => item.href === pathname)?.label}</strong></div>
          <div className="profile"><div className="avatar">{profile.displayName.slice(0, 1).toUpperCase()}</div><div><strong>{profile.displayName}</strong><small>{profile.role.name}</small></div></div>
          <button type="button" className="ghost icon-button" title="修改密码" aria-label="修改密码" onClick={() => setPasswordOpen((open) => !open)}>
            <KeyRound size={16} />
          </button>
          <button
            type="button"
            className="ghost icon-button"
            title="退出登录"
            aria-label="退出登录"
            onClick={() => {
              void logout().then(() => router.replace("/login"));
            }}
          >
            <LogOut size={16} />
          </button>
        </header>
        <main className="workspace">{passwordOpen ? <PasswordForm onDone={() => setPasswordOpen(false)} /> : null}
        {children}</main>
      </div>
    </div>
  );
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      await api("/admin/api/auth/password", {
        method: "POST",
        body: JSON.stringify({ oldPassword, newPassword }),
      });
      setOldPassword("");
      setNewPassword("");
      setMessage("密码已更新，其他设备需要重新登录");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "修改失败");
    }
  }

  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <div className="row">
        <input type="password" value={oldPassword} placeholder="原密码" onChange={(event) => setOldPassword(event.target.value)} required />
        <input
          type="password"
          value={newPassword}
          placeholder="新密码，至少 8 位"
          minLength={8}
          onChange={(event) => setNewPassword(event.target.value)}
          required
        />
        <button type="submit">保存</button>
        <button type="button" className="ghost" onClick={onDone}>
          取消
        </button>
      </div>
      {message ? <p className="muted">{message}</p> : null}
    </form>
  );
}
