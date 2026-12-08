import { formatCny } from "@faka/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckoutForm } from "./checkout-form";
import { getProduct } from "@/lib/api";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function CheckoutPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const product = await getProduct(slug);
  if (!product) notFound();
  return (
    <main className="mx-auto max-w-xl">
      <p className="eyebrow">CHECKOUT / 确认购买</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">{product.name}</h1>
      <p className="mt-3 text-3xl font-semibold">{formatCny(product.priceCnyFen)}</p>
      <p className="mt-4 text-sm leading-6 text-muted">报价保留 5 分钟。付款成功后交付卡片。</p>
      <p className="mt-3 text-sm">库存 {product.stock} 张</p>
      {product.stock > 0 ? <CheckoutForm slug={product.slug} /> : <p className="mt-6 text-sm">暂时缺货，请稍后再来。</p>}
    </main>
  );
}
