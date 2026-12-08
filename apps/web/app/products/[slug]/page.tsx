import { formatCny, type PublicProduct } from "@faka/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { getProduct } from "@/lib/api";
import { CardVisual } from "@/app/components/card-visual";
import { ArrowUpRight } from "lucide-react";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProduct(slug);
  if (!product) return { title: "未找到商品" };
  return {
    title: product.name,
    description: product.summary,
    alternates: { canonical: `/products/${product.slug}` },
    openGraph: { title: product.name, description: product.summary, url: `/products/${product.slug}` },
  };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const product = await getProduct(slug);
  if (!product) {
    return (
      <main>
        <h1 className="text-3xl font-semibold">没有这个商品</h1>
        <Link href="/" className="mt-4 inline-block text-accent">
          返回首页
        </Link>
      </main>
    );
  }
  return (
    <main className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
      <ProductJsonLd product={product} />
      <div>
        <p className="eyebrow">THE COLLECTION / 数字订阅</p>
        <h1 className="mt-6 text-3xl font-semibold">{product.name}</h1>
        <p className="mt-4 text-sm leading-8 text-muted">{product.summary}</p>
        <div className="mt-8 space-y-4 leading-8">
          {product.description.split("\n").map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </div>
      <aside className="lg:sticky lg:top-6">
        <CardVisual graphite={slug.includes("claude")} />
        <p className="text-sm text-muted">到手价</p>
        <p className="mt-1 text-4xl font-semibold tracking-tight">{formatCny(product.priceCnyFen)}</p>
        <p className="mt-3 text-sm">库存 {product.stock} 张</p>
        {product.stock > 0 ? <Link href={`/checkout/${product.slug}`} className="button mt-6 w-full">
          购买这张卡<ArrowUpRight size={16} />
        </Link> : <p className="mt-6 text-sm text-muted">暂时缺货</p>}
        <p className="mt-3 text-xs leading-5 text-muted">报价保留 5 分钟。支付完成后用口令查看卡号。</p>
      </aside>
    </main>
  );
}

function ProductJsonLd({ product }: { product: PublicProduct }) {
  const data = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.summary,
    url: `${siteUrl}/products/${product.slug}`,
    offers: {
      "@type": "Offer",
      priceCurrency: "CNY",
      price: (product.priceCnyFen / 100).toFixed(2),
      availability: product.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    },
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}
