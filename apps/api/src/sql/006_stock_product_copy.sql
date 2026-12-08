UPDATE products SET description = '这张虚拟卡包含开卡成本和约一个月 Plus 订阅额度。平台提前采购并备好卡库存，你用支付宝或微信付款后，系统从现货中分配一张卡，在订单页交付卡号、有效期和安全码。OpenAI 是否接受这张卡取决于实际卡段和账单地址，本站保证交付商品对应的虚拟卡。'
WHERE slug = 'chatgpt-plus' AND description = '这张卡把开卡费和约一个月 Plus 订阅额度做在同一张虚拟卡里。你用支付宝或微信付款，到账后系统从 USDT 库存里开卡，卡号显示在订单页。OpenAI 是否接受这张卡取决于当时的卡段和账单地址，本站只保证把卡开出来并交付卡号。';

UPDATE products SET description = '平台提前采购对应商品的虚拟卡并备好现货库存。你用支付宝或微信付款后，系统从库存中分配一张卡。使用下单时设置的口令，可以在订单页查看卡号、有效期和安全码。Claude 是否接受这张卡取决于实际卡段和账单地址。'
WHERE slug = 'claude-pro' AND description = 'Claude 与 ChatGPT 都走卡组织收款，但接受的卡段经常不一样。这张卡单独开给 Claude 订阅，避免和 ChatGPT 绑在同一张卡上。支付完成后用下单时设置的口令查看卡号、有效期和安全码。';
