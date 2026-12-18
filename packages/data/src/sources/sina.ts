/**
 * 新浪财经 A 股日 K 与后复权数据源：
 * - 日 K（不复权）：money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData
 *   单次请求最多可取 3000+ 交易日（约 12 年），成交量单位为股（shares）。
 * - 后复权收盘价：finance.sina.com.cn/realstock/company/{sym}/houfuquan.js
 *   纯等比后复权（4 位小数），由 hfqClose / rawClose 还原等比复权因子（相邻非除权日抖动 < 0.05% 吸附为常数）。
 */
import type { DateStr } from "@ivan/core";
import type { HttpLike } from "../http.ts";
import type { KBar } from "./tencent.ts";
import type { IndexBar, SourceBars } from "./types.ts";

export const SINA_KLINE_HOST = "money.finance.sina.com.cn";
export const SINA_HFQ_HOST = "finance.sina.com.cn";

const SINA_HEADERS = { Referer: "https://finance.sina.com.cn" };

/** 600519.SH → sh600519，000001.SZ → sz000001，430047.BJ → bj430047 */
export function toSinaSym(code: string): string {
  const [num, ex] = code.split(".");
  if (ex === "SH") return `sh${num}`;
  if (ex === "SZ") return `sz${num}`;
  if (ex === "BJ") return `bj${num}`;
  throw new Error(`新浪数据源暂不支持代码：${code}`);
}

interface SinaRawItem {
  day: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

function estimateDataLen(from: DateStr, to: DateStr): number {
  const days = Math.max(1, Math.ceil((Date.parse(to) - Date.parse(from)) / 86_400_000));
  // 每年约 245 个交易日，留足余量并封顶 4000
  return Math.min(4000, Math.max(120, Math.ceil(days * 0.78) + 80));
}

export async function sinaKline(
  http: HttpLike,
  sym: string,
  from: DateStr,
  to: DateStr,
): Promise<KBar[]> {
  const datalen = estimateDataLen(from, to);
  const url =
    `https://${SINA_KLINE_HOST}/quotes_service/api/json_v2.php/CN_MarketData.getKLineData` +
    `?symbol=${encodeURIComponent(sym)}&scale=240&ma=no&datalen=${datalen}`;
  const raw = await http.json<SinaRawItem[] | null>(url, { headers: SINA_HEADERS });
  if (!Array.isArray(raw)) return [];
  const out: KBar[] = [];
  for (const item of raw) {
    const date = item.day?.slice(0, 10) as DateStr | undefined;
    if (!date || date < from || date > to) continue;
    const open = Number(item.open);
    const high = Number(item.high);
    const low = Number(item.low);
    const close = Number(item.close);
    const volume = Number(item.volume);
    if (![open, high, low, close].every((x) => Number.isFinite(x) && x > 0)) continue;
    out.push({ date, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

/** 解析 houfuquan.js 中的 _YYYY_MM_DD:"123.4567" 映射；拿不到或为空返回空 Map */
export async function sinaHfqMap(http: HttpLike, sym: string): Promise<Map<DateStr, number>> {
  const url = `https://${SINA_HFQ_HOST}/realstock/company/${encodeURIComponent(sym)}/houfuquan.js`;
  let text: string;
  try {
    text = await http.text(url, { headers: SINA_HEADERS, retries: 1 });
  } catch {
    return new Map();
  }
  const map = new Map<DateStr, number>();
  const body = text.match(/data:\{([^}]*)\}/)?.[1];
  if (!body) return map;
  for (const m of body.matchAll(/_(\d{4})_(\d{2})_(\d{2}):"([^"]+)"/g)) {
    const v = Number(m[4]);
    if (Number.isFinite(v) && v > 0) map.set(`${m[1]}-${m[2]}-${m[3]}` as DateStr, v);
  }
  return map;
}

/**
 * 从新浪不复权日 K + 后复权收盘价还原等比复权因子。
 * houfuquan.js 保留 4 位小数，相邻非除权日 ratio 会有 ~1e-5 舍入抖动，
 * 相对变化 < 5e-4 时沿用前一日因子，避免产生虚假除权事件。
 */
export function buildSinaAdjFactors(bars: readonly KBar[], hfqMap: ReadonlyMap<DateStr, number>): number[] {
  const factors: number[] = new Array(bars.length);
  let prev = 1;
  let initialized = false;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const h = hfqMap.get(b.date);
    if (h !== undefined && b.close > 0) {
      const ratio = h / b.close;
      if (Number.isFinite(ratio) && ratio > 0) {
        if (!initialized) {
          prev = ratio;
          initialized = true;
        } else if (Math.abs(ratio / prev - 1) >= 5e-4) {
          prev = ratio;
        }
      }
    }
    factors[i] = prev;
  }
  return factors;
}

export async function sinaDailyBars(
  http: HttpLike,
  code: string,
  from: DateStr,
  to: DateStr,
): Promise<SourceBars> {
  const sym = toSinaSym(code);
  const raw = await sinaKline(http, sym, from, to);
  if (!raw.length) {
    return {
      bars: [],
      caliber: "raw+adj_factor",
      adjFactor: [],
      volumeUnit: "shares",
      currency: "CNY",
    };
  }
  const hfqMap = await sinaHfqMap(http, sym);
  const adjFactor = buildSinaAdjFactors(raw, hfqMap);
  return {
    bars: raw.map((b) => ({ ...b, amount: null })),
    caliber: "raw+adj_factor",
    adjFactor,
    volumeUnit: "shares",
    currency: "CNY",
  };
}

export async function sinaIndexBars(
  http: HttpLike,
  sym: string,
  from: DateStr,
  to: DateStr,
): Promise<IndexBar[]> {
  const bars = await sinaKline(http, sym, from, to);
  return bars.map((b) => ({ date: b.date, close: b.close }));
}
