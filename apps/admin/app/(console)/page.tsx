"use client";

import { FormEvent, useEffect, useState } from "react";
import { api, yuan } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Wallet, LockKeyhole, ClipboardList, CircleAlert, RefreshCw } from "lucide-react";
import { PageHeading, Metric, Status } from "../../lib/ui";

const statusLabel: Record<string, string> = {
  pending_payment: "待支付",
  inventory_held: "已支付，等待发货",
  issuing: "发货中",
  delivered: "已交付",
  refunded: "已退款",
  refund_pending: "退款处理中",
  closed: "已关闭",
};

const domainLabel: Record<string, string> = {
  pay: "收款",
  treasury: "补仓",
  issuer: "发卡",
};

type Provider = {
  domain: string;
  code: string;
  name: string;
  is_default: boolean;
  ready: boolean;
  message: string;
  config: Record<string, string>;
};

type Product = {
  slug: string;
  name: string;
  price_cny_fen: number;
  usdt_micro: string;
  published: boolean;
};

type Overview = {
  balance: { available_micro: string; held_micro: string } | null;
  providers: Provider[];
  orders: Array<{
    order_no: string;
    product_name: string;
    status: string;
    issue_attempts: number;
    pay_provider: string;
    issuer_provider: string | null;
  }>;
  products: Product[];
};

export default function DashboardPage() {
  const { profile } = useSession();
  const [data, setData] = useState<Overview | null>(null);
  const [message, setMessage] = useState("");
  const [epay, setEpay] = useState({ pid: "", key: "", gateway: "", type: "alipay" });
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [tab, setTab] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const can = (code: string) => profile?.permissions.includes(code) ?? false;
  const tabs = [
    { id: "orders", label: "最近订单", show: can("order.view") },
    { id: "products", label: "商品管理", show: can("product.view") },
    { id: "providers", label: "通道配置", show: can("provider.view") },
    { id: "balance", label: "余额调整", show: can("inventory.adjust") },
  ].filter((item) => item.show);
  const activeTab = tab ?? tabs[0]?.id;

  async function refresh() {
    const body = await api<Overview>("/admin/api/overview");
    setData(body);
    const current = body.providers.find((item) => item.domain === "pay" && item.code === "epay");
    if (current) {
      setEpay((prev) => ({
        ...prev,
        pid: current.config.pid || "",
        gateway: current.config.gateway || "",
        type: current.config.type || "alipay",
      }));
    }
  }

  useEffect(() => {
    if (!profile) return;
    refresh().catch((error) => setMessage(error instanceof Error ? error.message : "加载失败"));
  }, [profile]);

  async function saveProduct(event: FormEvent, product: Product) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const yuanText = String(form.get("yuan") ?? "");
    if (!/^\d+(\.\d{1,2})?$/.test(yuanText)) {
      setMessage("价格格式不正确");
      return;
    }
    const [whole, frac = ""] = yuanText.split(".");
    const priceCnyFen = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
    const usdt = String(form.get("usdt") ?? "");
    if (!/^\d+(\.\d{1,6})?$/.test(usdt)) { setMessage("USDT 成本格式不正确"); return; }
    const [units, micros = ""] = usdt.split(".");
    const usdtMicro = (BigInt(units) * BigInt(1000000) + BigInt(micros.padEnd(6, "0"))).toString();
    await api(`/admin/api/products/${product.slug}`, {
      method: "POST",
      body: JSON.stringify({ priceCnyFen, usdtMicro, published: form.get("published") === "on" }),
    });
    setMessage(`${product.name} 已保存`);
    await refresh();
  }

  return (
    <>
      <PageHeading title="业务概览" eyebrow="Workspace / Overview" actions={<button className="ghost" disabled={refreshing} onClick={() => { setRefreshing(true); void refresh().catch((e) => setMessage(e.message)).finally(() => setRefreshing(false)); }}><RefreshCw size={15} />刷新</button>} />
      {message ? <p className="muted">{message}</p> : null}
      {data ? <div className="stats">
        <Metric label="可用余额" value={data.balance ? (Number(data.balance.available_micro) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }) : "—"} unit="USDT" icon={Wallet} />
        <Metric label="采购冻结" value={data.balance ? (Number(data.balance.held_micro) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }) : "—"} unit="USDT" icon={LockKeyhole} tone="blue" />
        <Metric label="最近订单" value={can("order.view") ? data.orders.length : "—"} unit="笔" icon={ClipboardList} tone="gray" />
        <Metric label="最近订单待退款" value={can("order.view") ? data.orders.filter((o) => o.status === "refund_pending").length : "—"} unit="笔" icon={CircleAlert} tone="amber" />
      </div> : <p className="muted">正在加载...</p>}
      <div className="tabs" role="tablist" aria-label="业务视图">{tabs.map((item) => <button key={item.id} id={`tab-${item.id}`} role="tab" aria-controls={`view-${item.id}`} aria-selected={activeTab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}</div>
      <div hidden={activeTab !== "balance"} id="view-balance" role="tabpanel" aria-labelledby="tab-balance">
      {data?.balance ? (
        <>
          <h2>USDT 库存</h2>
          <p>
            可用 {Number(data.balance.available_micro) / 1e6} USDT，冻结 {Number(data.balance.held_micro) / 1e6} USDT
          </p>
          {can("inventory.adjust") ? (
            <form
              className="form-band"
              onSubmit={async (event) => {
                event.preventDefault();
                setMessage("");
                try {
                  if (!/^-?\d+(\.\d{1,6})?$/.test(amount)) throw new Error("请输入最多六位小数的 USDT 金额");
                  const [whole, fraction = ""] = amount.replace("-", "").split(".");
                  const micro = (BigInt(whole) * BigInt(1000000) + BigInt(fraction.padEnd(6, "0"))) * (amount.startsWith("-") ? BigInt(-1) : BigInt(1));
                  await api("/admin/api/inventory", { method: "POST", body: JSON.stringify({ amountMicro: micro.toString(), reason }) });
                  setAmount("");
                  setReason("");
                  await refresh();
                } catch (error) {
                  setMessage(error instanceof Error ? error.message : "调整失败");
                }
              }}
            >
              <label>调整金额（USDT）<input value={amount} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} required /></label>
              <label>调整原因<input value={reason} placeholder="填写资金调整原因" onChange={(event) => setReason(event.target.value)} required /></label>
              <button type="submit">确认调整</button>
            </form>
          ) : null}
        </>
      ) : null}
      </div>
      <div hidden={activeTab !== "products"} id="view-products" role="tabpanel" aria-labelledby="tab-products">
      {data && data.products.length > 0 ? (
        <>
          <h2>商品</h2>
          <div className="table-scroll"><table>
            <thead>
              <tr>
                <th>名称</th>
                <th>价格</th>
                <th>采购成本（USDT）</th>
                <th>上架</th>
                {can("product.update") ? <th></th> : null}
              </tr>
            </thead>
            <tbody>
              {data.products.map((product) => (
                <tr key={product.slug}>
                  {can("product.update") ? (
                    <ProductRow product={product} onSubmit={(event) => void saveProduct(event, product).catch((error) => setMessage(error instanceof Error ? error.message : "保存失败"))} />
                  ) : (
                    <>
                      <td>{product.name}</td>
                      <td>{yuan(product.price_cny_fen)} 元</td>
                      <td>{Number(product.usdt_micro) / 1e6}</td>
                      <td>{product.published ? "是" : "否"}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      ) : null}
      </div>
      <div hidden={activeTab !== "providers"} id="view-providers" role="tabpanel" aria-labelledby="tab-providers">
      {data && data.providers.length > 0 ? (
        <>
          <h2>服务通道</h2>
          <div className="table-scroll"><table>
            <thead>
              <tr>
                <th>能力</th>
                <th>厂家</th>
                <th>状态</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.providers.map((item) => (
                <tr key={`${item.domain}-${item.code}`}>
                  <td>{domainLabel[item.domain] ?? item.domain}</td>
                  <td>
                    {item.name} / {item.code}
                  </td>
                  <td>
                    {item.is_default ? "当前" : "备用"} · {item.message}
                  </td>
                  <td>
                    {can("provider.switch") && !item.is_default && item.ready ? (
                      <button
                        type="button"
                        onClick={() => {
                          void api("/admin/api/providers/active", {
                            method: "POST",
                            body: JSON.stringify({ domain: item.domain, code: item.code }),
                          })
                            .then(refresh)
                            .catch((error) => setMessage(error instanceof Error ? error.message : "切换失败"));
                        }}
                      >
                        设为当前
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {can("provider.config") ? (
            <>
              <h2>易支付配置</h2>
              <form
                className="row"
                onSubmit={(event) => {
                  event.preventDefault();
                  void api("/admin/api/providers/config", {
                    method: "POST",
                    body: JSON.stringify({ domain: "pay", code: "epay", config: epay }),
                  })
                    .then(async () => {
                      setEpay((prev) => ({ ...prev, key: "" }));
                      setMessage("易支付配置已保存");
                      await refresh();
                    })
                    .catch((error) => setMessage(error instanceof Error ? error.message : "保存失败"));
                }}
              >
                <input value={epay.pid} placeholder="商户号" onChange={(event) => setEpay({ ...epay, pid: event.target.value })} />
                <input
                  type="password"
                  value={epay.key}
                  placeholder="密钥，留空则不改"
                  onChange={(event) => setEpay({ ...epay, key: event.target.value })}
                />
                <input value={epay.gateway} placeholder="网关地址" onChange={(event) => setEpay({ ...epay, gateway: event.target.value })} />
                <select aria-label="默认支付方式" value={epay.type} onChange={(event) => setEpay({ ...epay, type: event.target.value })}><option value="alipay">支付宝</option><option value="wxpay">微信支付</option></select>
                <button type="submit">保存</button>
              </form>
            </>
          ) : null}
        </>
      ) : null}
      </div>
      <div hidden={activeTab !== "orders"} id="view-orders" role="tabpanel" aria-labelledby="tab-orders">
      {data && data.orders.length > 0 ? (
        <>
          <h2>最近订单</h2>
          <div className="table-scroll"><table>
            <thead>
              <tr>
                <th>订单</th>
                <th>商品</th>
                <th>状态</th>
                <th>收款</th>
                <th>发卡</th>
                <th>处理</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((order) => (
                <tr key={order.order_no}>
                  <td>{order.order_no}</td>
                  <td>{order.product_name}</td>
                  <td><Status value={order.status}>{statusLabel[order.status] ?? order.status}</Status></td>
                  <td>{order.pay_provider}</td>
                  <td>{order.issuer_provider ?? ""}</td>
                  <td>{order.status === "refund_pending" && can("order.refund") ? (
                    <button type="button" onClick={() => {
                      void api(`/admin/api/orders/${order.order_no}/refund`, { method: "POST" })
                        .then(async () => { setMessage("已请求退款，请核对订单状态"); await refresh(); })
                        .catch((error) => setMessage(error instanceof Error ? error.message : "退款失败"));
                    }}>重试退款</button>
                  ) : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      ) : null}
      {data?.orders.length === 0 ? <div className="empty">暂无订单</div> : null}
      </div>
    </>
  );
}

function ProductRow({ product, onSubmit }: { product: Product; onSubmit: (event: FormEvent) => void }) {
  return (
    <>
      <td>{product.name}</td>
      <td><input form={`product-${product.slug}`} name="yuan" defaultValue={yuan(product.price_cny_fen)} aria-label="价格（元）" required style={{ width: 110 }} /></td>
      <td><input form={`product-${product.slug}`} name="usdt" defaultValue={(Number(product.usdt_micro) / 1000000).toFixed(6)} aria-label="USDT 成本" required inputMode="decimal" style={{ width: 130 }} /></td>
      <td>
          <label>
            <input form={`product-${product.slug}`} name="published" type="checkbox" defaultChecked={product.published} /> 上架
          </label>
      </td>
      <td>
        <form id={`product-${product.slug}`} className="row" onSubmit={onSubmit}>
          <button type="submit">保存</button>
        </form>
      </td>
    </>
  );
}
