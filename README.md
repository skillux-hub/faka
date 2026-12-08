# Faka

数字订阅卡平台，包含商城（3000）、API（3001）、平台后台（3002）和发卡 Worker。

业务流程、订单状态、库存变化和运营操作见 [业务流程文档](docs/business-flow.md)。

## 前台与个人账户

前台使用石墨黑、银色卡片与青绿主题，包括卡片精选、订单追踪、帮助中心和账户空间。首页主视觉为项目生成的概念卡片图，卡片及真实支付能力仍以实际上游为准。

用户在 `/login` 注册或登录，账户空间 `/account` 提供卡包、交易账单和账户设置。登录购买时订单自动关联当前账户；历史游客订单可以凭订单号和口令收录。未登录购买继续保留订单口令查询。

账户会话采用 HttpOnly Cookie，数据库只保存会话哈希；前台通过同源 `/api` 转发访问 API。用户名与密码登录，密码至少 6 位。修改密码后全部账户会话失效。卡密默认隐藏，列表只返回卡尾号；账户只能访问自己的订单，详情仍遵守原有卡密查看期限。

前台浏览器验证：设置 `PLAYWRIGHT_MODULE` 到可用的 Playwright 模块后运行 `node scripts/web-ui-smoke.mjs`。脚本创建并清理专用测试账户，卡片展示和结账提交使用拦截响应，不发起真实购买或支付。

## 当前需求与实现

消费者链路：易支付收款 → 查询对应商品的虚拟卡库存 → 事务内分配一张现货卡 → 凭口令查看卡密。下单先检查现货，付款后再取卡；不占用 USDT，也不在付款后现买卡。报价有效期 5 分钟，无现货或过期到账走退款。

后台链路：准备 USDT → 手动或按商品库存阈值自动采购虚拟卡 → 加密入库 → 等待售出。采购请求幂等，USDT 在创建采购单时冻结，卡入库时核销。厂家明确未扣款、未开卡的失败可释放资金；结果不明确时保留资金待核对。自动购卡默认关闭。

后台按三组业务管理：

| 模块 | 入口与操作 |
| --- | --- |
| USDT 管理 | `/treasury/providers` 转出账户配置；`/treasury` 准备转账、确认 USDT 转出、查询厂家到账；`/treasury/ledger` 资金流水 |
| 支付管理 | `/payments/providers` 厂家配置；`/payments` 收款与退款流水、查询及退款重试 |
| 虚拟卡管理 | `/cards/providers` 厂家管理；`/cards` 卡尾号和销售状态；`/cards/purchases` 手动采购、自动采购与采购记录 |

厂家管理支持现有注册厂家的名称编辑、启停、密钥配置和默认厂家切换。未接入的厂家不可设为默认；默认厂家须先切换后才能停用。新增真实厂家仍需实现适配器并注册。

USDT 流程：输入要转入厂家的数量 → 查询转出账户余额、网络与手续费 → 准备转账单 → 核对收款地址后确认转出 → 查询链上提币 → 确认厂家入账 → 增加购卡可用余额。到账数量与网络手续费分开，欧易账户需有数量加手续费的余额。提币成功不会直接增加厂家余额。

开发环境有模拟 USDT 转出、模拟链上成功、模拟厂家到账三个阶段。生产环境禁止模拟来源。欧易适配器已实现账户余额、网络手续费、链上提币及记录查询；Bitget、Gate 仍未接入。旧人民币充值记录和流程已删除，本次直接重置开发资金表，没有兼容迁移。

支付通知验签并核对商户、支付状态、金额和收款厂家。重复通知不会重复交付，一张卡只绑定一个消费者订单。卡密加密保存，凭口令查询，默认查看期限 30 天。

## 启动

已有 `.env` 时保留现有配置；新环境根据 `.env.example` 设置数据库、Redis、卡密加密密钥和初始化账号口令。

```powershell
npm install
npm run dev:infra
npm run dev:api
npm run dev:worker
npm run dev:web
npm run dev:admin
```

每个常驻命令在独立终端运行。初始管理员用户名为 `admin`，密码由 `ADMIN_TOKEN` 初始化。已有账号的密码不会被环境变量覆盖。

开发环境默认模拟收款与发卡，生成的卡明确标为测试卡。生产环境设置 `DEV_MOCK_PAY=false`，模拟支付入口和模拟厂家不可用。在后台配置易支付并切换为当前收款厂家。

```powershell
npm test
npm run test:integration
node scripts/smoke.mjs
```

集成测试需要 PostgreSQL 和 Redis，创建并清理随机独立 schema，不改动业务表。烟雾测试需要 API、Worker、商城运行，以及 `.env` 中的管理员登录配置；仅在模拟模式及模拟采购厂家下自动补足测试卡，并创建一张模拟消费者订单。

## 真实上游适配

目前可运行易支付 V1 适配、模拟购卡入库、库存发货、手动 / 自动模拟采购及 USDT 转账流程。欧易接口以拦截 HTTP 响应验证，未进行真实提币；Coinepay、DogPay 已接入只读账户查询，真实购卡尚未开通。

### 厂家账户查询

`/cards/providers` 支持 Coinepay、DogPay 凭证配置及手动同步。查询状态与采购状态独立，填好查询密钥不会启用真实采购，也不会切换默认采购厂家。

- Coinepay：App ID、Secret；余额查询还需卡头 `headerId`、套餐 `packageId`，可选首充报价金额 `firstDepositAmount`。按 [HMAC 文档](https://docs.coinepay.net/guide/authentication) 签名，使用 [卡片列表](https://docs.coinepay.net/api/cards-list) 获取全部历史虚拟卡及活跃数量，使用 [只读首充报价](https://docs.coinepay.net/api/first-deposit-preview) 获取账户可用余额。冻结余额、剩余开卡额度没有公开独立接口，显示未提供；报价接口不扣款、不申请卡片。
- DogPay：选择沙箱或生产环境，配置 App ID、Secret；白标账户可填写实体 ID。使用官方 OAuth 获取并缓存令牌，查询卡账户余额、卡列表和开卡额度。卡账户余额按返回币种显示，不把 USD 当成 USDT；开卡额度是账户可开卡名额，不是厂家待售库存。参见 [认证文档](https://docs.dogpay.com/docs/authentication-overview)、[卡账户余额](https://docs.dogpay.com/reference/openapiaccountcontroller_getmasterbalance)、[剩余开卡额度](https://docs.dogpay.com/reference/openapicardcontroller_countcard)。

本地待售/已售数量只统计本平台已入库的卡，与厂家账户的卡片数量分开。同步结果不会增加本地卡库存或修改 USDT 账本。同步失败保留上次成功数据并显示失败状态与更新时间；配置变化后旧快照不再展示。查询要求 `provider.view` 和 `inventory.view` 权限，密钥不下发到浏览器。未配置凭证不调用上游接口；测试均使用拦截响应，没有真实充值或购卡。

DogPay 虚拟卡数量需要完整扫描分页，当前单次最多 100 页（每页 10 条），并设置扫描时间上限；超限、重复页或扫描途中数量变化时显示不可用，不拿部分结果冒充总数。厂家账户余额仅作查询展示，不能据此自动认定某笔 USDT 转账已到账。

易支付按 [V1 文档](https://yzf.yzfpay.com/doc/v1_legacy_api.html) 使用 `submit.php`、MD5 通知及 `api.php?act=refund`。退款按 JSON `code` 判断，默认成功码为 `0`；服务商有差异时在厂家配置设置 `refundSuccessCode`。退款失败或网络结果未知保留 `refund_pending`，后台可在核对后重试，避免未经核对自动重复申请。

发卡适配入口：`apps/api/src/providers/types.ts` 中的 `IssuerAdapter` 和 `apps/api/src/registry.ts` 中的 `registerIssuer`。实现 `ready(config)` 和 `issue(input, config)`，并注册对应的数据库厂家。`issue` 必须用 `input.orderNo` 对查余额、开卡、充值、查询卡密整个过程做持久化幂等，只有到账确认后才返回卡密。只有厂家明确确认未开卡、未扣款时，错误才能带 `safeToRefund: true`。未知结果不得添加该标志。

转出适配入口为 `TreasuryAdapter` / `registerTreasury`，实现 `prepareTransfer`、`submitTransfer`、`queryTransfer`。欧易配置位于后台转出账户：API Key、Secret Key、Passphrase、账户所属 API 域名、USDT 网络、已验证收款地址、收款厂家代码、最高手续费，以及必要的接收方信息 JSON。参见 [欧易官方 API 文档](https://www.okx.com/docs-v5/)。密钥仅保存在服务端并脱敏展示，前端不直接请求欧易。

转出前固定数量、地址、链、手续费和来源 Key 指纹。以 32 位无连字符 UUID 作为欧易 `clientId`，保存提交状态后才发出提币请求；超时或进程中断只查原提币记录，不自动重发。金额、地址或链不符不记账。同一到账凭证只入账一次。

厂家可实现 `IssuerAdapter.queryFunding` 自动核验交易哈希与到账数量；未实现时，提币成功后需管理员在厂家账户核实，再填写厂家凭证确认入账。Worker 每 15 秒查询。低余额生成待确认转账单默认关闭，开启后仍需点击确认转出，不自动提币。

资金开发结构在 `sql/treasury_schema.sql`，仅本机开发重置可运行 `node scripts/reset-treasury.mjs`。浏览器验证可运行 `node scripts/transfer-ui-smoke.mjs`，资金请求全部拦截，不修改真实余额。

商品 `price_cny_fen` 是人民币售价，`usdt_micro` 是人工配置的单张卡采购成本，目前未接入实时汇率和费用报价接口。真实发卡上游、链、BIN、充值回调与成本接口确定后才能完成相应生产对接。
