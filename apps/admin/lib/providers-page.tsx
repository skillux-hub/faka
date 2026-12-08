"use client";

import { useEffect, useState } from "react";
import { Save, RefreshCw, Settings2, X } from "lucide-react";
import { api } from "./api";
import { useSession } from "./session";
import { PageHeading, Status } from "./ui";

type Provider = { domain: string; code: string; name: string; enabled: boolean; is_default: boolean; ready: boolean; queryReady?: boolean; querySupported?: boolean; config: Record<string, string> };
type IssuerStats = {
  local: { total: number; available: number; sold: number };
  upstream: { balances: { asset: string; available: string; frozen: string | null }[]; totalCards: number | null; activeCards: number | null; remainingQuota: number | null; cardLimit: number | null; warnings: string[] } | null;
  syncedAt: string | null; attemptedAt: string | null; error: string | null;
};
function amount(value: string) { const [whole, fraction = ""] = value.split("."); const tail = fraction.replace(/0+$/, ""); return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${tail ? `.${tail}` : ""}`; }
const issuerFields: Record<string, string> = { appId: "App ID / API Key", environment: "接口环境", entityId: "实体 ID（白标账户选填）", headerId: "卡头 ID（hdr_）", packageId: "套餐 ID（pkg_）", firstDepositAmount: "首充报价金额（选填，仅查询）" };
const titles = { treasury: "USDT 转出账户", pay: "支付厂家管理", issuer: "虚拟卡厂家管理" };
const fieldNames: Record<string, string> = { pid: "商户号", key: "API Key / 商户密钥", gateway: "网关地址", type: "默认支付方式", refundSuccessCode: "退款成功代码", secret: "Secret Key", passphrase:"API Passphrase", apiBase:"欧易 API 域名", chain:"USDT 网络", toAddress:"已验证的厂家收款地址", recipientIssuer:"收款厂家代码", maxFeeUsdt:"最高手续费（USDT）", recipientInfo:"接收方信息（rcvrInfo JSON）", token: "访问令牌", password: "密码" };

export default function ProvidersPage({ domain }: { domain: keyof typeof titles }) {
  const { profile } = useSession();
  const [rows, setRows] = useState<Provider[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [stats, setStats] = useState<Record<string, IssuerStats>>({});
  const [syncing, setSyncing] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const canEdit = profile?.permissions.includes("provider.config");
  const canSwitch = profile?.permissions.includes("provider.switch");
  const canQuery = profile?.permissions.includes("provider.view") && profile.permissions.includes("inventory.view");
  async function refresh() {
    const result = await api<{ providers: Provider[] }>(`/admin/api/providers?domain=${domain}`);
    setRows(result.providers);
    if (domain === "issuer" && canQuery) {
      const values = await Promise.all(result.providers.map(async (p) => [p.code, await api<IssuerStats>(`/admin/api/issuers/${p.code}/stats`)] as const));
      setStats(Object.fromEntries(values));
    }
    setLoaded(true);
  }
  async function sync(p: Provider) {
    setSyncing(p.code); setMessage("");
    try {
      const value = await api<IssuerStats>(`/admin/api/issuers/${p.code}/sync`, { method: "POST" });
      setStats((current) => ({ ...current, [p.code]: value }));
      const partial = value.upstream?.warnings.some((warning) => /失败|未提供|不可用|仅提供部分|配置/.test(warning));
      setMessage(value.error ? `${p.name}：${value.error}` : `${p.name} 已同步${partial ? "，部分数据未提供或不可用" : ""}`);
      setViewing(p.code);
    } catch (e) { setMessage(e instanceof Error ? e.message : "同步失败"); }
    finally { setSyncing(null); }
  }
  useEffect(() => { if (profile) void refresh().catch((e) => setMessage(e.message)); }, [profile, domain]);
  async function mutate(path: string, body: unknown) {
    setBusy(true); setMessage("");
    try { await api(path, { method: "POST", body: JSON.stringify(body) }); await refresh(); setMessage("已保存"); setEditing(null); }
    catch (e) { setMessage(e instanceof Error ? e.message : "操作失败"); }
    finally { setBusy(false); }
  }
  const current = rows.find((p) => p.code === editing);
  const details = viewing ? stats[viewing] : null;
  return <>
    <PageHeading title={titles[domain]} eyebrow={`${domain} / Providers`} actions={<button className="ghost" disabled={busy} onClick={() => { setBusy(true); void refresh().catch((e) => setMessage(e.message)).finally(() => setBusy(false)); }}><RefreshCw size={15} />刷新</button>} />
    {message && <p role="status">{message}</p>}
    {!loaded ? <p className="muted">正在加载...</p> : <div className="table-scroll"><table className={domain === "issuer" ? "issuer-table" : ""}><thead><tr><th>厂家</th><th>接入状态</th>{domain === "issuer" && canQuery && <><th>厂家可用余额</th><th>上游虚拟卡 / 可用</th><th>剩余开卡额度</th><th>本地待售 / 已售</th></>}<th>启用</th><th>默认厂家</th><th>操作</th></tr></thead><tbody>
      {rows.map((p) => <tr key={p.code}><td><strong>{p.name}</strong><div>{p.code}</div></td><td><Status value={p.ready || p.queryReady ? "active" : "review"}>{p.ready ? "已就绪" : p.queryReady ? "查询已配置" : "待配置 / 待接入"}</Status>{p.querySupported && !p.ready && <div>采购未开通</div>}</td>
        {domain === "issuer" && canQuery && <>
          <td>{stats[p.code]?.upstream?.balances.length ? stats[p.code].upstream!.balances.map((b) => <div className="issuer-balance" key={b.asset}><strong>{amount(b.available)}</strong> {b.asset}</div>) : "未获取"}
            <div>{stats[p.code]?.error ? "同步失败，数据未更新" : stats[p.code]?.syncedAt ? new Date(stats[p.code].syncedAt!).toLocaleString("zh-CN", { hour12: false }) : "尚未同步"}</div></td>
          <td>{stats[p.code]?.upstream?.totalCards ?? "未获取"} / {stats[p.code]?.upstream?.activeCards ?? "未获取"}</td>
          <td>{stats[p.code]?.upstream?.remainingQuota ?? "未提供"}</td>
          <td>{stats[p.code]?.local.available ?? "未获取"} / {stats[p.code]?.local.sold ?? "未获取"}</td>
        </>}
        <td>{p.enabled ? "启用" : "停用"}</td><td>{p.is_default ? <Status value="active">当前默认</Status> : "—"}</td><td><div className="row">
        {canQuery && p.querySupported && <button className="ghost" disabled={busy || syncing !== null || !p.queryReady || !p.enabled} onClick={() => void sync(p)}><RefreshCw size={14} />{syncing === p.code ? "同步中" : "同步"}</button>}
        {canQuery && domain === "issuer" && <button className="ghost" onClick={() => setViewing(viewing === p.code ? null : p.code)}>详情</button>}
        {canEdit && <button className="ghost" disabled={busy} onClick={() => setEditing(p.code)}><Settings2 size={14} />编辑</button>}
        {canSwitch && !p.is_default && <button disabled={busy || !p.ready || !p.enabled} onClick={() => void mutate("/admin/api/providers/active", { domain, code: p.code })}>设为默认</button>}
      </div></td></tr>)}
    </tbody></table></div>}
    {domain === "issuer" && details && <section className="panel">
      <div className="page-heading"><h2>{rows.find((p) => p.code === viewing)?.name} · 账户概况</h2><button className="ghost icon-button" title="关闭详情" aria-label="关闭详情" onClick={() => setViewing(null)}><X size={16} /></button></div>
      <div className="row"><span>本地卡片 {details.local.total}</span><span>待售 {details.local.available}</span><span>已售 {details.local.sold}</span><span>开卡总额度 {details.upstream?.cardLimit ?? "未提供"}</span></div>
      {details.upstream?.balances.map((b) => <p key={b.asset}>{b.asset} 可用余额：{amount(b.available)}，冻结余额：{b.frozen === null ? "未提供" : amount(b.frozen)}</p>)}
      {details.error && <p className="error">{details.error}</p>}
      {details.upstream?.warnings.map((warning) => <p className="muted" key={warning}>{warning}</p>)}
      <p className="muted">最近成功同步：{details.syncedAt ? new Date(details.syncedAt).toLocaleString("zh-CN", { hour12: false }) : "尚未同步"}</p>
    </section>}
    {current && <section className="panel" key={current.code}>
      <div className="page-heading"><h2>{current.name}</h2><button className="ghost icon-button" title="关闭编辑" aria-label="关闭编辑" onClick={() => setEditing(null)}><X size={16} /></button></div>
      <form className="form-band" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void mutate("/admin/api/providers/update", { domain, code: current.code, name: f.get("name"), enabled: current.is_default || f.get("enabled") === "on" }); }}>
        <label>厂家名称<input name="name" defaultValue={current.name} maxLength={80} required disabled={busy} /></label>
        <label className="row"><input name="enabled" type="checkbox" defaultChecked={current.enabled} disabled={busy || current.is_default} />启用厂家</label>
        <button disabled={busy}><Save size={15} />保存厂家</button>
      </form>
      {Object.keys(current.config).length > 0 && <><h2>接口配置</h2><form className="form-band" onSubmit={(e) => { e.preventDefault(); void mutate("/admin/api/providers/config", { domain, code: current.code, config: Object.fromEntries(new FormData(e.currentTarget)) }); }}>
        {Object.entries(current.config).map(([key, value]) => <label key={key}>{issuerFields[key] ?? fieldNames[key] ?? key}
          {key === "type" ? <select name={key} defaultValue={value} disabled={busy}><option value="alipay">支付宝</option><option value="wxpay">微信支付</option></select> : key === "environment" ? <select name={key} defaultValue={value} disabled={busy}><option value="sandbox">沙箱</option><option value="production">生产</option></select> : <input name={key} type={["key", "secret", "token", "password","passphrase"].includes(key) ? "password" : "text"} defaultValue={value === "已设置" ? "" : value} placeholder={value === "已设置" ? "已设置，留空保留" : ""} disabled={busy} />}
        </label>)}<button disabled={busy}><Save size={15} />保存配置</button>
      </form></>}
    </section>}
  </>;
}
