/**
 * 新浪财经适配器（A 股日 K 与价格指数）：
 * - 日线：不复权日 K + houfuquan.js 等比后复权 → raw+adj_factor，成交量单位为股（shares）
 * - 指数：A 股价格指数日 K（新浪代码与腾讯一致，如 sh000300、sz399006）
 */
import { SINA_HFQ_HOST, SINA_KLINE_HOST, sinaDailyBars, sinaIndexBars } from "../sina.ts";
import type { SourceAdapter } from "../types.ts";

export const sinaAdapter: SourceAdapter = {
  id: "sina",
  label: "新浪",
  hosts: { bars: [SINA_KLINE_HOST, SINA_HFQ_HOST], index: [SINA_KLINE_HOST] },
  banRisk: 1,
  capabilities: { bars: ["A"], index: ["A"] },
  dailyBars(ctx, code, from, to) {
    return sinaDailyBars(ctx.http, code, from, to);
  },
  indexBars(ctx, sym, from, to) {
    return sinaIndexBars(ctx.http, sym, from, to);
  },
};
