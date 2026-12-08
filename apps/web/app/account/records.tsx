"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatCny, orderStatusLabel, type OrderStatus } from "@faka/shared";
import { ChevronLeft, ChevronRight, Plus, CreditCard, ArrowUpRight, Link2 } from "lucide-react";
import { customerApi, useCustomer } from "@/lib/customer";
import { CardVisual } from "../components/card-visual";
type Item = { orderNo: string; status: OrderStatus; priceCnyFen: number; createdAt: string; deliveredAt: string | null; productName: string; slug: string; lastFour: string | null };
type Records = { items: Item[]; total: number; summary: { cards: number; orders: number; pending: number; spent: string } };
export function AccountRecords({ cards = false }: { cards?: boolean }) {
  const { user } = useCustomer(); const [data, setData] = useState<Records | null>(null);
  const [page, setPage] = useState(1); const [revision, setRevision] = useState(0);
  const [error, setError] = useState(""); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!user) return; let stopped = false; setBusy(true); setError("");
    void customerApi<Records>(`/api/customer/orders?cards=${cards}&page=${page}`).then((v) => { if (!stopped) setData(v); }).catch((e) => { if (!stopped) setError(e.message); }).finally(() => { if (!stopped) setBusy(false); });
    return () => { stopped = true; };
  }, [user, page, cards, revision]);
  return <>
    {error && <p className="error-note" role="alert">{error}</p>}
    {data && <div className="account-stats"><div><small>卡包藏卡</small><strong>{data.summary.cards}</strong></div><div><small>累计支付（元）</small><strong>{(Number(data.summary.spent) / 100).toFixed(2)}</strong></div><div><small>待完成交易</small><strong>{data.summary.pending}</strong></div></div>}
    <div className="section-heading"><h2>{cards ? "你的卡片" : "交易账单"}</h2><Link className="button secondary" href="/#collection"><Plus size={15} />选购卡片</Link></div>
    {!data ? <p className="form-note">正在加载...</p> : !data.total ? <div className="empty-state"><CreditCard size={32} /><h2>{cards ? "你的第一张卡，从这里开始" : "还没有交易记录"}</h2><p>{cards ? "已交付的卡片会出现在卡包中。" : "每一次购买，都能在这里追踪。"}</p><Link className="button" href="/#collection">探索卡片<ArrowUpRight size={16} /></Link></div> : cards ? <div className="account-card-grid">{data.items.map((item) => <article key={item.orderNo} className="owned-card"><CardVisual graphite={item.slug.includes("claude")} lastFour={item.lastFour ?? "••••"} /><h2>{item.productName}</h2><p className="muted">{item.orderNo}</p><Link href={`/account/cards/${item.orderNo}`} className="button secondary">查看卡片<ArrowUpRight size={15} /></Link></article>)}</div> : <div className="table-wrap"><table><thead><tr><th>时间 / 订单</th><th>卡片</th><th>金额</th><th>状态</th><th>详情</th></tr></thead><tbody>{data.items.map((v) => <tr key={v.orderNo}><td>{new Date(v.createdAt).toLocaleString("zh-CN")}<div className="form-note" style={{ margin: 0 }}>{v.orderNo}</div></td><td>{v.productName}</td><td>{formatCny(v.priceCnyFen)}</td><td><span className={`status-label ${v.status}`}>{orderStatusLabel[v.status]}</span></td><td><Link className="text-link" href={`/account/cards/${v.orderNo}`}>查看<ArrowUpRight size={14} /></Link></td></tr>)}</tbody></table></div>}
    {data && data.total > 20 && <div className="pagination"><button className="icon-button" title="上一页" aria-label="上一页" disabled={busy || page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>第 {page} 页 · 共 {data.total} 条<button className="icon-button" title="下一页" aria-label="下一页" disabled={busy || page * 20 >= data.total} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button></div>}
    {!cards && <form className="claim-form form-stack" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); const form = e.currentTarget; setBusy(true); setError(""); setMessage(""); try { await customerApi("/api/customer/claim", { method: "POST", body: JSON.stringify({ orderNo: String(f.get("orderNo")).trim(), passphrase: f.get("passphrase") }) }); form.reset(); setPage(1); setRevision((n) => n + 1); setMessage("订单已收录到账户"); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}><h2>收录历史订单</h2><label>订单号<input name="orderNo" required maxLength={80} /></label><label>订单口令<input name="passphrase" type="password" minLength={6} maxLength={64} required /></label>{message && <p className="success-note" role="status">{message}</p>}<button className="button secondary" disabled={busy}><Link2 size={15} />收录到账户</button></form>}
  </>;
}
