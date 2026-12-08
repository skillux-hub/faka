import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "帮助中心",
  description: "Faka 的付款、出卡和查卡方式。商品页可以被搜索引擎收录，订单和卡号不会。",
};

const items = [
  ["如何购买和付款？", "选择卡片后，使用支付宝或微信完成付款。登录购买的卡片将归入你的账户；未登录购买时，请妥善保存订单号和口令。"],
  ["付款后，去哪里查看卡片？", "支付到账并交付后，登录账户空间，在卡包中查看卡片。未登录购买的订单可在订单追踪页查询，也可以凭订单号和口令收录到账户。卡密默认可查看 30 天。"],
  ["ChatGPT 和 Claude", "两家都用国际卡收款，但接受的卡段会变。建议各用一张卡，并使用与账单地址一致的网络环境。本站交付卡号，不保证商户一定扣款成功。"],
  ["失败了怎么办", "付款后若库存不足，订单会进入原路退款流程。如果退款接口没有成功，订单会停在退款处理中，需要人工跟进。"],
];

export default function FaqPage() {
  return (
    <main>
      <div className="page-intro"><div className="eyebrow">SUPPORT / 帮助</div><h1>帮助中心</h1><p>关于卡片、购买和账户，你可能关心的事。</p></div>
      <div className="mt-8 grid gap-4">
        {items.map(([title, body]) => (
          <details key={title} className="border-b border-line px-1 py-5">
            <summary className="cursor-pointer text-base">{title}</summary>
            <p className="mt-2 leading-7 text-muted">{body}</p>
          </details>
        ))}
      </div>
    </main>
  );
}
