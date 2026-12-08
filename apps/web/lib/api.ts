import type { PublicProduct } from "@faka/shared";

const apiUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3001";

export async function getProducts(): Promise<PublicProduct[]> {
  try {
    const response = await fetch(`${apiUrl}/api/products`, { cache: "no-store" });
    if (!response.ok) return [];
    return (await response.json()) as PublicProduct[];
  } catch {
    return [];
  }
}

export async function getProduct(slug: string): Promise<PublicProduct | null> {
  try {
    const response = await fetch(`${apiUrl}/api/products/${slug}`, { cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as PublicProduct;
  } catch {
    return null;
  }
}

export const publicApiUrl = "";
