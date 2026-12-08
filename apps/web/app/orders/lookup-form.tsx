"use client";

import { formatCny, type OrderView } from "@faka/shared";
import { useState } from "react";
import { SecretCard } from "@/app/components/secret-card";
import { publicApiUrl } from "@/lib/api";

export function LookupForm() {
  const [orderNo, setOrderNo] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
    const response = await fetch(`${publicApiUrl}/api/orders/${encodeURIComponent(orderNo.trim())}`, {
      headers: { "x-order-secret": passphrase },
      cache: "no-store",
    });
    const data = (await response.json()) as OrderView & { error?: string };
    if (!response.ok) {
      setOrder(null);
      setError(data.error ?? "查询失败");
      return;
    }
    setOrder(data);
    } catch { setError("网络连接失败，请稍后再试"); setOrder(null); }
    finally { setBusy(false); }
  }

  return (
    <>
      <form onSubmit={submit} className="mt-8 space-y-4 rounded-3xl border border-line bg-card p-6">
        <label className="block text-sm">
          订单号
          <input value={orderNo} onChange={(event) => setOrderNo(event.target.value)} required className="mt-2 w-full rounded-xl border border-line bg-white px-3 py-3" />
        </label>
        <label className="block text-sm">
          口令
          <input value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required type="password" className="mt-2 w-full rounded-xl border border-line bg-white px-3 py-3" />
        </label>
        <button type="submit" disabled={busy} className="button w-full">
          {busy ? "正在查询..." : "追踪订单"}
        </button>
      </form>
      {error ? <p className="mt-4 text-red-800">{error}</p> : null}
      {order?.card ? (
        <div className="mt-6 space-y-3">
          <p className="text-sm text-muted">
            {order.productName} · {formatCny(order.priceCnyFen)}
          </p>
          <SecretCard {...order.card} />
        </div>
      ) : order ? (
        <p className="mt-6 rounded-2xl border border-line bg-card px-4 py-3">{order.status === "delivered" ? "卡密查看期限已过，请联系客服。" : order.statusLabel}</p>
      ) : null}
    </>
  );
}
