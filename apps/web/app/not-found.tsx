import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl rounded-3xl border border-line bg-card px-6 py-10">
      <h1 className="text-3xl font-semibold tracking-tight">页面不存在</h1>
      <p className="mt-3 text-muted">这个地址没有对应的商品或说明。</p>
      <Link href="/" className="mt-6 inline-block rounded-xl bg-accent px-5 py-3 text-accent-ink">
        返回首页
      </Link>
    </main>
  );
}
