"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { api, formatTime } from "./api";
import { useSession } from "./session";
import { CreditCard, PackageCheck, ShoppingCart, CircleAlert, RefreshCw, Plus } from "lucide-react";
import { PageHeading, Metric, Status } from "./ui";

type Product = { slug: string; name: string; costMicro: string; available: number; sold: number; purchasing: number; autoBuy: boolean; minStock: number; targetStock: number };
type Stock = {
  products: Product[];
  cards: Array<{ id: string; productName: string; provider: string; lastFour: string; status: string; orderNo: string | null; createdAt: string }>;
  purchases: Array<{ id: string; productName: string; provider: string; costMicro: string; status: string; attempts: number; note: string | null; createdAt: string }>;
};
const labels: Record<string, string> = { pending: "待采购", processing: "采购中", completed: "已入库", failed: "采购失败", review: "待核对", available: "待售", sold: "已售出" };

export default function CardsPage({ purchases = false }: { purchases?: boolean }) {
  const { profile } = useSession();
  const [data, setData] = useState<Stock | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const requestId = useRef<string | null>(null);
  const canAdjust = profile?.permissions.includes("inventory.adjust");
  async function refresh() { setData(await api<Stock>("/admin/api/cards")); }
  useEffect(() => {
    if (!profile) return;
    let stopped = false;
    const tick = () => { void api<Stock>("/admin/api/cards").then((v) => { if (!stopped) setData(v); }).catch((e) => { if (!stopped) setMessage(e.message); }); };
    tick(); const timer = setInterval(tick, 5000);
    return () => { stopped = true; clearInterval(timer); };
  }, [profile]);
  async function mutate(path: string, body: unknown) {
    setBusy(true); setMessage("");
    try { await api(path, { method: "POST", body: JSON.stringify(body) }); await refresh(); setMessage("已保存"); return true; }
    catch (error) { setMessage(error instanceof Error ? error.message : "操作失败"); return false; }
    finally { setBusy(false); }
  }
  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    requestId.current ??= crypto.randomUUID();
    const saved = await mutate("/admin/api/cards/purchase", { slug: form.get("slug"), quantity: Number(form.get("quantity")), requestId: requestId.current });
    if (saved) { requestId.current = null; setMessage("采购单已创建"); }
  }
  return <>
    <PageHeading title={purchases ? "虚拟卡采购" : "虚拟卡库存"} eyebrow={purchases ? "Cards / Procurement" : "Cards / Inventory"} actions={<button className="ghost" disabled={busy} onClick={() => { setBusy(true); void refresh().catch((e) => setMessage(e.message)).finally(() => setBusy(false)); }}><RefreshCw size={15} />刷新</button>} />
    {message ? <p role="status">{message}</p> : null}
    {!data ? <p>正在加载...</p> : <>
      <div className="stats">
        <Metric label="待售虚拟卡" value={data.products.reduce((n, p) => n + p.available, 0)} unit="张" icon={CreditCard} />
        <Metric label="已售虚拟卡" value={data.products.reduce((n, p) => n + p.sold, 0)} unit="张" icon={PackageCheck} tone="blue" />
        <Metric label="采购中" value={data.products.reduce((n, p) => n + p.purchasing, 0)} unit="张" icon={ShoppingCart} tone="amber" />
        <Metric label="低库存商品" value={data.products.filter((p) => p.available < p.minStock).length} unit="项" icon={CircleAlert} tone="gray" />
      </div>
      {purchases && canAdjust ? <>
        <h2>手动购卡</h2>
        <form className="form-band" onSubmit={buy} onChange={() => { requestId.current = null; }}>
          <label>商品 <select name="slug" disabled={busy} required>{data.products.map((p) => <option key={p.slug} value={p.slug}>{p.name} · {Number(p.costMicro) / 1000000} USDT / 张</option>)}</select></label>
          <label>数量 <input name="quantity" type="number" defaultValue={1} min={1} max={100} required disabled={busy} style={{ width: 90 }} /></label>
          <button disabled={busy || data.products.length === 0}><Plus size={16} />购买虚拟卡</button>
        </form>
      </> : null}
      {purchases && <><h2>商品库存与自动采购</h2>
      <div className="table-scroll"><table className="cards-table"><thead><tr><th>商品</th><th>待售</th><th>已售</th><th>采购中</th><th>自动采购</th></tr></thead><tbody>
        {data.products.map((p) => <tr key={p.slug}><td>{p.name}</td><td>{p.available}</td><td>{p.sold}</td><td>{p.purchasing}</td><td>
          <form className="row" key={`${p.slug}:${p.autoBuy}:${p.minStock}:${p.targetStock}`} onSubmit={(event) => {
            event.preventDefault(); const form = new FormData(event.currentTarget);
            void mutate(`/admin/api/cards/${p.slug}/settings`, { autoBuy: form.get("autoBuy") === "on", minStock: Number(form.get("minStock")), targetStock: Number(form.get("targetStock")) });
          }}>
            <label><input name="autoBuy" type="checkbox" defaultChecked={p.autoBuy} disabled={!canAdjust || busy} /> 启用</label>
            <label>低于 <input name="minStock" type="number" min={0} max={99} defaultValue={p.minStock} required disabled={!canAdjust || busy} style={{ width: 76 }} /> 张</label>
            <label>补至 <input name="targetStock" type="number" min={1} max={100} defaultValue={p.targetStock} required disabled={!canAdjust || busy} style={{ width: 76 }} /> 张</label>
            {canAdjust ? <button disabled={busy}>保存</button> : null}
          </form>
        </td></tr>)}
      </tbody></table></div>
      <h2>采购记录 <small className="muted">最近 100 条</small></h2>
      <div className="table-scroll"><table className="cards-table"><thead><tr><th>时间</th><th>商品 / 厂家</th><th>USDT</th><th>状态</th><th>备注</th></tr></thead><tbody>
        {data.purchases.length === 0 ? <tr><td colSpan={5}>暂无采购记录</td></tr> : data.purchases.map((p) => <tr key={p.id}><td>{formatTime(p.createdAt)}</td><td>{p.productName}<div>{p.provider}</div></td><td>{Number(p.costMicro) / 1000000}</td><td><Status value={p.status}>{labels[p.status]}</Status></td><td>{p.note ?? "-"}</td></tr>)}
      </tbody></table></div></>}
      {!purchases && <><h2>卡库存明细</h2><p className="muted">最近 100 张</p>
      <div className="table-scroll"><table className="cards-table"><thead><tr><th>入库时间</th><th>商品</th><th>厂家</th><th>尾号</th><th>状态</th><th>订单号</th></tr></thead><tbody>
        {data.cards.length === 0 ? <tr><td colSpan={6}>暂无虚拟卡库存</td></tr> : data.cards.map((c) => <tr key={c.id}><td>{formatTime(c.createdAt)}</td><td>{c.productName}</td><td>{c.provider}</td><td>•••• {c.lastFour}</td><td><Status value={c.status}>{labels[c.status]}</Status></td><td>{c.orderNo ?? "-"}</td></tr>)}
      </tbody></table></div></>}
    </>}
  </>;
}
