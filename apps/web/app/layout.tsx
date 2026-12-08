import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { CustomerProvider } from "@/lib/customer";
import { SiteHeader } from "./components/site-header";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Faka 虚拟卡",
    template: "%s · Faka",
  },
  description: "精选 ChatGPT、Claude 数字订阅卡，支持支付宝与微信购买。在账户空间集中管理卡片与交易。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen"><CustomerProvider>
        <SiteHeader />
        <div className="site-content">{children}</div>
        <footer className="site-footer"><div><Link href="/" className="wordmark">Faka.</Link><span>连接你的数字生活</span></div><nav><Link href="/faq">帮助中心</Link><Link href="/orders">订单追踪</Link></nav><p>卡片是否被订阅服务接受，以该服务实际审核为准。</p></footer>
      </CustomerProvider>
      </body>
    </html>
  );
}
