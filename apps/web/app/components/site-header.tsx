"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, Layers3, Menu, X, UserRound } from "lucide-react";
import { useState } from "react";
import { useCustomer } from "@/lib/customer";

export function SiteHeader() {
  const { user, loading } = useCustomer();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return <header className="site-header"><div className="site-header-inner">
    <Link href="/" className="wordmark" aria-label="Faka 首页"><Layers3 size={26} /><span>Faka<span className="brand-dot">.</span></span></Link>
    <nav className={`site-nav${open ? " open" : ""}`} aria-label="网站导航">
      {[["/", "卡片精选"], ["/orders", "订单追踪"], ["/faq", "帮助中心"]].map(([href, label]) => <Link href={href} key={href} className={pathname === href ? "active" : ""} onClick={() => setOpen(false)}>{label}</Link>)}
    </nav>
    <Link href={user ? "/account" : "/login"} className="header-account"><UserRound size={16} /><span>{loading ? "账户" : user ? "账户空间" : "登录 / 注册"}</span><ArrowUpRight size={14} /></Link>
    <button className="icon-button menu-toggle" aria-label="切换菜单" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={20} /> : <Menu size={20} />}</button>
  </div></header>;
}
