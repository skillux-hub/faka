"use client";

import { useState } from "react";
import { publicApiUrl } from "@/lib/api";
import Link from "next/link";
import { useCustomer } from "@/lib/customer";
import { ArrowRight, LockKeyhole } from "lucide-react";

export function CheckoutForm({ slug }: { slug: string }) {
  const { user, loading } = useCustomer();
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [paymentType, setPaymentType] = useState("alipay");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const lookupSecret = user ? crypto.randomUUID() : passphrase;
      const response = await fetch(`${publicApiUrl}/api/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, passphrase: lookupSecret, paymentType }),
        credentials: "same-origin",
      });
      const data = (await response.json()) as { error?: string; orderNo?: string; payUrl?: string };
      if (!response.ok || !data.orderNo || !data.payUrl) {
        setError(data.error ?? "下单失败");
        setPending(false);
        return;
      }
      sessionStorage.setItem(`faka:secret:${data.orderNo}`, lookupSecret);
      window.location.href = data.payUrl;
    } catch {
      setError("网络错误");
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="form-stack" style={{ marginTop: 28 }}>
      {user ? <p className="success-note"><LockKeyhole size={14} style={{ display: "inline", marginRight: 8 }} />卡片将归入 {user.displayName} 的卡包</p> : <p className="form-note"><Link href={`/login?next=${encodeURIComponent(`/checkout/${slug}`)}`}>登录后购卡</Link>，在账户中集中管理；也可凭口令购买。</p>}
      {!user &&
      <label className="block text-sm">
        订单口令
        <input
          required
          minLength={6}
          maxLength={64}
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          className="mt-2 w-full rounded-xl border border-line bg-white px-3 py-3"
          autoComplete="new-password"
          placeholder="至少 6 位，不要告诉别人"
        />
      </label>}
      <fieldset className="flex gap-6">
        <legend className="mb-2 text-sm">支付方式</legend>
        <label><input type="radio" name="paymentType" value="alipay" checked={paymentType === "alipay"} onChange={() => setPaymentType("alipay")} /> 支付宝</label>
        <label><input type="radio" name="paymentType" value="wxpay" checked={paymentType === "wxpay"} onChange={() => setPaymentType("wxpay")} /> 微信支付</label>
      </fieldset>
      {error ? <p className="text-sm text-red-800">{error}</p> : null}
      <button type="submit" disabled={pending || loading} className="button">
        {pending ? "正在创建" : "确认并支付"}<ArrowRight size={16} />
      </button>
    </form>
  );
}
