import type { MetadataRoute } from "next";
import { getProducts } from "@/lib/api";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const products = await getProducts();
  return [
    { url: site, changeFrequency: "daily", priority: 1 },
    { url: `${site}/faq`, changeFrequency: "monthly", priority: 0.4 },
    ...products.map((product) => ({
      url: `${site}/products/${product.slug}`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
  ];
}
