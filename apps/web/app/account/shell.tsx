"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CreditCard, ReceiptText, Settings2, LogOut } from "lucide-react";
import { useCustomer } from "@/lib/customer";
export function AccountShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useCustomer();
  const pathname = usePathname(); const router = useRouter();
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  useEffect(() => { if (!loading && !user && !leaving) router.replace(`/login?next=${encodeURIComponent(pathname)}`); }, [user, loading, router, pathname, leaving]);
  if (!user) return <p className="form-note">正在进入账户空间...</p>;
  return <><div className="detail-top"><div className="page-intro"><div className="eyebrow">ACCOUNT SPACE</div><h1>{user.displayName}，欢迎回来</h1></div><button className="icon-button" title="退出账户" aria-label="退出账户" disabled={leaving} onClick={() => { setLeaving(true); void logout().then(() => router.replace("/")).catch((e) => { setError(e.message); setLeaving(false); }); }}><LogOut size={17} /></button></div>{error && <p role="alert" className="error-note">{error}</p>}
    <nav className="account-tabs" aria-label="账户导航">{[{ href: "/account", label: "卡包", icon: CreditCard }, { href: "/account/transactions", label: "交易账单", icon: ReceiptText }, { href: "/account/settings", label: "账户设置", icon: Settings2 }].map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={pathname === href || (href === "/account" && pathname.startsWith("/account/cards/")) ? "active" : ""}><Icon size={16} />{label}</Link>)}</nav>{children}</>;
}
