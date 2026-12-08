export type ProviderConfig = Record<string, string>;

export type PayCreateInput = {
  orderNo: string;
  amountFen: number;
  title: string;
  notifyUrl: string;
  returnUrl: string;
  paymentType?: "alipay" | "wxpay";
};

export type PayNotice = {
  orderNo: string;
  tradeNo: string;
  amountFen: number;
};

export interface PayAdapter {
  code: string;
  ready(config: ProviderConfig): boolean;
  createPayment(input: PayCreateInput, config: ProviderConfig): Promise<{ payUrl: string }>;
  verifyNotify(params: Record<string, string>, config: ProviderConfig): PayNotice;
  refund(
    input: { orderNo: string; tradeNo: string | null; amountFen: number },
    config: ProviderConfig,
  ): Promise<"done" | "manual">;
}

export type IssueRequest = {
  orderNo: string;
  usdtMicro: bigint;
  productSlug: string;
};

export type IssuedCard = {
  cardId: string;
  pan: string;
  exp: string;
  cvv: string;
  holder: string;
  test: boolean;
};

export interface IssuerAdapter {
  code: string;
  ready(config: ProviderConfig): boolean;
  queryReady?(config: ProviderConfig): boolean;
  getOverview?(config: ProviderConfig): Promise<IssuerOverview>;
  issue(input: IssueRequest, config: ProviderConfig): Promise<IssuedCard>;
  queryFunding?(input: { txId: string; chain: string; toAddress: string }, config: ProviderConfig): Promise<{ received: boolean; amountMicro?: string; receipt?: string }>;
}

export type IssuerOverview = {
  balances: { asset: string; available: string; frozen: string | null; source: string }[];
  totalCards: number | null;
  activeCards: number | null;
  remainingQuota: number | null;
  cardLimit: number | null;
  warnings: string[];
  fetchedAt: string;
};

export interface TreasuryAdapter {
  code: string;
  ready(config: ProviderConfig): boolean;
  message: string;
  prepareTransfer?(amountMicro: string, config: ProviderConfig): Promise<{ feeMicro: string; availableMicro: string }>;
  submitTransfer?(input: TransferRequest, config: ProviderConfig): Promise<{ withdrawalId: string }>;
  queryTransfer?(input: TransferRequest & { withdrawalId?: string }, config: ProviderConfig): Promise<TransferState>;
}

export type TransferRequest = { requestId: string; amountMicro: string; feeMicro: string; chain: string; toAddress: string; recipientInfo: Record<string,string> };
export type TransferState = { found: boolean; withdrawalId?: string; status?: 'processing'|'sent'|'failed'; txId?: string; amountMicro?: string; chain?: string; toAddress?: string };
