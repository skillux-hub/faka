import type { Metadata } from "next";
import { LookupForm } from "./lookup-form";

export const metadata: Metadata = {
  title: "订单追踪",
  robots: { index: false, follow: false },
};

export default function OrdersPage() {
  return (
    <main className="mx-auto max-w-xl">
      <div className="page-intro"><div className="eyebrow">ORDER TRACKING</div><h1>订单追踪</h1><p>凭订单号和口令，查看交付进度与卡片。</p></div>
      <LookupForm />
    </main>
  );
}
