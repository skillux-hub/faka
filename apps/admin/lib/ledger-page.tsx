"use client";

import { useEffect, useState } from "react";
import { Search, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { api, formatTime } from "./api";
import { useSession } from "./session";
import { PageHeading, Status } from "./ui";

type Entry = { id: string; amount: string; created_at: string; provider: string; reference?: string; reason?: string; available_after?: string; held_after?: string; order_no?: string; trade_no?: string; product?: string; kind?: string; status?: string };
type Result = { items: Entry[]; total: number; page: number; received?: string; refunded?: string };
const reasons: Record<string, string> = { supplier_funding: "厂家到账", reserve: "采购冻结", consume: "采购扣款", release: "冻结释放", card_purchase_failed: "采购失败退回", manual: "手动调整" };
const statusLabels: Record<string, string> = { delivered: "已交付", inventory_held: "待发货", issuing: "发货中", refund_pending: "待退款", refunded: "已退款", closed: "已关闭" };
export default function LedgerPage({ kind }: { kind: "usdt" | "payment" }) {
  const { profile } = useSession();
  const [query, setQuery] = useState({ q: "", provider: "", kind: "", page: 1 });
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!profile) return;
    let stopped = false; setLoading(true); setError("");
    const params = new URLSearchParams({ ...query, page: String(query.page) });
    void api<Result>(`${kind === "usdt" ? "/admin/api/treasury/ledger" : "/admin/api/payments"}?${params}`).then((v) => { if (!stopped) setData(v); }).catch((e) => { if (!stopped) setError(e.message); }).finally(() => { if (!stopped) setLoading(false); });
    return () => { stopped = true; };
  }, [profile, query, kind, revision]);
  const amount = (v: string) => (Number(v) / (kind === "usdt" ? 1e6 : 100)).toLocaleString("en-US", { minimumFractionDigits: kind === "usdt" ? 6 : 2, maximumFractionDigits: 6 });
  return <>
    <PageHeading title={kind === "usdt" ? "USDT 流水" : "支付流水"} eyebrow={kind === "usdt" ? "Treasury / Ledger" : "Payments / Transactions"} actions={<button className="ghost" disabled={loading} onClick={() => setRevision((v) => v + 1)}><RefreshCw size={15} />刷新</button>} />
    {error && <p className="error" role="alert">{error}</p>}
    <form className="form-band" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); setQuery({ q: String(f.get("q")), provider: String(f.get("provider")), kind: String(f.get("kind")), page: 1 }); }}>
      <label>{kind === "usdt" ? "凭证 / 原因" : "订单号 / 交易号"}<input name="q" maxLength={100} placeholder="搜索流水" /></label>
      <label>厂家代码<input name="provider" maxLength={40} placeholder="全部厂家" /></label>
      <label>类型<select name="kind"><option value="">全部类型</option>{kind === "usdt" ? Object.entries(reasons).map(([v, name]) => <option key={v} value={v}>{name}</option>) : <><option value="payment">收款</option><option value="refund">退款</option></>}</select></label>
      <button disabled={loading}><Search size={15} />查询</button>
    </form>
    {kind === "payment" && data && <p className="muted">筛选结果：收款 ¥{amount(data.received ?? "0")} · 退款 ¥{amount(data.refunded ?? "0")}</p>}
    <div className="table-scroll" style={{ marginTop: 24 }} aria-busy={loading}><table><thead><tr><th>时间</th><th>{kind === "usdt" ? "凭证 / 关联单号" : "订单 / 交易号"}</th><th>厂家</th><th>类型</th><th>{kind === "usdt" ? "可用余额变动（USDT）" : "金额（元）"}</th>{kind === "usdt" ? <><th>可用余额</th><th>冻结余额</th></> : <><th>商品</th><th>订单状态</th><th>操作</th></>}</tr></thead><tbody>
      {data?.items.map((v) => <tr key={v.id}><td>{formatTime(v.created_at)}</td><td>{kind === "usdt" ? v.reference : <>{v.order_no}<div>{v.trade_no}</div></>}</td><td>{v.provider || "—"}</td><td>{kind === "usdt" ? reasons[v.reason ?? ""] ?? v.reason : v.kind === "payment" ? "收款" : "退款"}</td><td className={Number(v.amount) > 0 ? "positive number" : Number(v.amount) < 0 ? "negative number" : "number"}>{Number(v.amount) > 0 ? "+" : ""}{amount(v.amount)}</td>{kind === "usdt" ? <><td>{amount(v.available_after ?? "0")}</td><td>{amount(v.held_after ?? "0")}</td></> : <><td>{v.product}</td><td><Status value={v.status ?? ""}>{statusLabels[v.status ?? ""] ?? v.status}</Status></td><td>{v.status === "refund_pending" && profile?.permissions.includes("order.refund") && <button disabled={loading} onClick={async () => { setLoading(true); try { await api(`/admin/api/orders/${v.order_no}/refund`, { method: "POST" }); setRevision((n) => n + 1); } catch (e) { setError((e as Error).message); } finally { setLoading(false); } }}>重试退款</button>}</td></>}</tr>)}
      {!data?.items.length && <tr><td colSpan={kind === "usdt" ? 7 : 8}>{loading ? "正在加载..." : "暂无流水"}</td></tr>}
    </tbody></table></div>
    <div className="row" style={{ marginTop: 18 }}><button className="ghost icon-button" title="上一页" aria-label="上一页" disabled={loading || query.page <= 1} onClick={() => setQuery((v) => ({ ...v, page: v.page - 1 }))}><ChevronLeft size={16} /></button><span className="muted">第 {query.page} 页 · 共 {data?.total ?? 0} 条</span><button className="ghost icon-button" title="下一页" aria-label="下一页" disabled={loading || query.page * 30 >= (data?.total ?? 0)} onClick={() => setQuery((v) => ({ ...v, page: v.page + 1 }))}><ChevronRight size={16} /></button></div>
  </>;
}
