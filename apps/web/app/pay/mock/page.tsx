"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { publicApiUrl } from "@/lib/api";

function MockPayForm() {
  const params = useSearchParams();
  const orderNo = params.get("orderNo") ?? "";
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function pay() {
    setPending(true);
    setError("");
    const response = await fetch(`${publicApiUrl}/api/dev/orders/${orderNo}/mock-pay`, { method: "POST" });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) {
      setError(data.error ?? "支付失败");
      setPending(false);
      return;
    }
    window.location.href = `/pay/result?orderNo=${encodeURIComponent(orderNo)}`;
  }

  return (
    <main className="mx-auto max-w-xl rounded-3xl border border-line bg-card p-6">
      <p className="text-sm tracking-[0.16em] text-brass">本地环境</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">模拟支付</h1>
      <p className="mt-3 leading-7 text-muted">正式环境会跳到易支付的支付宝或微信。这里只确认这笔本地订单。</p>
      <p className="mt-6 font-mono text-sm">{orderNo}</p>
      {error ? <p className="mt-4 text-sm text-red-800">{error}</p> : null}
      <button type="button" onClick={pay} disabled={!orderNo || pending} className="mt-6 w-full rounded-xl bg-accent px-5 py-3 text-accent-ink disabled:opacity-60">
        {pending ? "处理中" : "确认支付"}
      </button>
    </main>
  );
}

export default function MockPayPage() {
  return (
    <Suspense>
      <MockPayForm />
    </Suspense>
  );
}
