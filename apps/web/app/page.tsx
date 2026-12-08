import { formatCny } from "@faka/shared";
import Link from "next/link";
import Image from "next/image";
import { ArrowUpRight, ArrowRight, ShieldCheck, Zap, WalletCards } from "lucide-react";
import { getProducts } from "@/lib/api";
import { CardVisual } from "./components/card-visual";

export default async function HomePage() {
  const products = await getProducts();
  return <main className="home">
    <section className="hero"><Image className="hero-art" src="/images/faka-hero.png" alt="银色与石墨色 Faka 虚拟卡概念展示" fill sizes="100vw" priority /><div className="hero-inner">
      <div className="eyebrow">DIGITAL ACCESS, REDEFINED</div><h1>Faka 数字订阅卡</h1><p className="hero-tagline">连接更多可能。</p>
      <p>为你的 AI 订阅准备一张专属虚拟卡。<br />精选卡片，在线购买，集中管理。</p>
      <div className="hero-actions"><a href="#collection" className="button">探索卡片<ArrowUpRight size={17} /></a><Link href="/account" className="text-link">进入账户空间<ArrowRight size={15} /></Link></div>
    </div></section>
    <section className="catalog" id="collection"><div className="section-heading"><div><div className="eyebrow">THE COLLECTION</div><h2>为你的订阅而选</h2></div><p>支付宝 / 微信支付 · 人民币结算</p></div>
      <ul className="product-grid">{products.map((p, i) => <li className="product-item" key={p.slug}><div className="product-top"><span>0{i + 1} / SUBSCRIPTION CARD</span><span className="stock-tag">{p.stock > 0 ? "现货可购" : "暂时售罄"}</span></div><CardVisual graphite={i % 2 === 1} /><h3>{p.name}</h3><p>{p.summary}</p><div className="product-buy"><strong>{formatCny(p.priceCnyFen)}</strong><span>人民币 / 张</span><Link className="button secondary" href={`/products/${p.slug}`}>了解卡片<ArrowUpRight size={15} /></Link></div></li>)}</ul>
      {!products.length && <div className="empty-state">卡片暂未上架，请稍后再来。</div>}
    </section>
    <section className="trust-band">{[{ icon: Zap, title: "现货交付", text: "付款到账后，自动分配卡片。" }, { icon: ShieldCheck, title: "私密卡片信息", text: "登录账户后查看，卡密加密保存。" }, { icon: WalletCards, title: "一个账户，集中掌握", text: "卡片与每一笔交易，清晰可查。" }].map(({ icon: Icon, title, text }) => <article key={title}><Icon /><div><h3>{title}</h3><p>{text}</p></div></article>)}</section>
  </main>;
}
