"use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import { type OrderView, formatCny } from "@faka/shared";
import { ArrowLeft } from "lucide-react";
import { customerApi } from "@/lib/customer";
import { SecretCard } from "@/app/components/secret-card";
export default function Page({ params }: { params: Promise<{ orderNo: string }> }) {
  const { orderNo } = use(params); const [data, setData] = useState<OrderView | null>(null); const [error, setError] = useState("");
  useEffect(() => { let stopped = false; let terminal = false;
    const tick = async () => { if (terminal) return; try { const v = await customerApi<OrderView>(`/api/customer/orders/${encodeURIComponent(orderNo)}`); if (!stopped) { setData(v); setError(""); terminal = ["delivered", "closed", "refunded"].includes(v.status); } } catch (e) { if (!stopped) setError((e as Error).message); } };
    void tick(); const timer = setInterval(() => void tick(), 3000); return () => { stopped = true; clearInterval(timer); };
  }, [orderNo]);
  return <><Link className="text-link" href="/account/transactions"><ArrowLeft size={16} />返回账单</Link><div className="page-intro" style={{ marginTop: 24 }}><h1>{data?.productName ?? "交易详情"}</h1><p>{orderNo}</p></div>{error && <p role="alert" className="error-note">{error}</p>}{data && <><p style={{ marginBottom: 24 }}>{formatCny(data.priceCnyFen)} <span className={`status-label ${data.status}`} style={{ marginLeft: 16 }}>{data.statusLabel}</span></p>{data.card ? <SecretCard {...data.card} /> : <p className="form-note">{data.status === "delivered" ? "卡密查看期限已过，请联系平台。" : data.status === "refunded" ? "款项已退回原支付账户。" : data.status === "pending_payment" ? "等待支付到账，报价有效至 " + new Date(data.expiresAt).toLocaleString("zh-CN") : data.status === "closed" ? "订单已关闭。" : "正在处理，请稍候。"}</p>}{data.cardExpiresAt && data.card && <p className="form-note">卡密可查看至 {new Date(data.cardExpiresAt).toLocaleString("zh-CN")}</p>}</>}</>;
}
