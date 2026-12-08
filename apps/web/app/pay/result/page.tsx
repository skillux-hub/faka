"use client";

import { formatCny, orderStatusLabel, type OrderView } from "@faka/shared";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { SecretCard } from "@/app/components/secret-card";
import { publicApiUrl } from "@/lib/api";
import { useCustomer } from "@/lib/customer";
import Link from "next/link";

function Result() {
  const { user, loading } = useCustomer();
  const params = useSearchParams();
  const orderNo = params.get("orderNo") ?? "";
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!orderNo || loading) return;
    const secret = sessionStorage.getItem(`faka:secret:${orderNo}`) ?? "";
    if (!secret && !user) {
      setError("这个浏览器里没有口令。请到查询订单页用订单号和口令查看。");
      return;
    }
    let stopped = false;
    async function tick() {
      try {
      let response = await fetch(user ? `/api/customer/orders/${encodeURIComponent(orderNo)}` : `${publicApiUrl}/api/orders/${encodeURIComponent(orderNo)}`, {
        headers: user ? {} : { "x-order-secret": secret },
        cache: "no-store",
      });
      if (user && response.status === 404 && secret) response = await fetch(`/api/orders/${encodeURIComponent(orderNo)}`, { headers: { "x-order-secret": secret }, cache: "no-store" });
      const data = (await response.json()) as OrderView & { error?: string };
      if (stopped) return;
      if (!response.ok) {
        setError(data.error ?? "查询失败");
        return;
      }
      setOrder(data);
      setError("");
      if (data.status === "delivered" || data.status === "refunded" || data.status === "closed") {
        stopped = true;
      }
      } catch { if (!stopped) setError("网络错误，请稍后重试"); }
    }
    void tick();
    const timer = window.setInterval(() => {
      if (!stopped) void tick();
    }, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [orderNo, user, loading]);

  return (
    <main className="mx-auto max-w-xl">
      <p className="text-sm tracking-[0.16em] text-brass">订单</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">支付结果</h1>
      <p className="mt-3 font-mono text-sm text-muted">{orderNo}</p>
      <Link className="text-link" href={user ? "/account/transactions" : "/orders"} style={{ marginTop: 16 }}>{user ? "前往交易账单" : "前往订单追踪"}</Link>
      {error ? <p className="mt-4 text-red-800">{error}</p> : null}
      {order ? (
        <section className="mt-6 space-y-4">
          <p>
            {order.productName}
            <span className="mx-2 text-muted">·</span>
            {formatCny(order.priceCnyFen)}
          </p>
          <p className="inline-block rounded-full bg-card px-3 py-1 text-sm ring-1 ring-line">
            {order.statusLabel || orderStatusLabel[order.status]}
          </p>
          {order.card ? <SecretCard {...order.card} /> : <p className="text-sm text-muted">{order.status === "delivered" ? "卡密查看期限已过，请联系客服。" : order.status === "refunded" ? "款项已退回原支付账户。" : order.status === "refund_pending" ? "正在处理原路退款。" : order.status === "closed" ? "报价已过期，订单已关闭。" : order.status === "pending_payment" ? "等待支付到账。" : "正在从卡库存发货，这页会自动刷新。"}</p>}
        </section>
      ) : null}
    </main>
  );
}

export default function ResultPage() {
  return (
    <Suspense>
      <Result />
    </Suspense>
  );
}
