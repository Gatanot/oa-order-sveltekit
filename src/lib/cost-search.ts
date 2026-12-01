// 成本库候选搜索：精确同名优先，其次子串/分词召回。
// 索引只在成本库加载/刷新时构建一次，输入时只做轻量查询。

export type CostSearchItem = {
  name: string;
  unit?: string;
  cost_unit: number;
};

export type CostSearchOption<T extends CostSearchItem> = {
  vendor: string;
  cost?: T;
};

type IndexedCost<T extends CostSearchItem> = {
  option: { vendor: string; cost: T };
  name: string;
  tokens: string[];
  vendorKey: string;
};

export type CostSearchIndex<T extends CostSearchItem> = {
  entries: Array<IndexedCost<T>>;
  byName: Map<string, Array<IndexedCost<T>>>;
  // token 倒排表在第一次搜索时才构建；只做同名匹配时不触发分词。
  byToken: Map<string, Array<IndexedCost<T>>> | null;
  useSegmenter: boolean;
};

// 超过这个规模时不再调用 Intl.Segmenter，改用 2-gram + 字母数字串，
// 避免十万级成本库在首次构建索引时阻塞主线程。
const SEGMENTER_ITEM_LIMIT = 5_000;
// 单个 token 的倒排表过大时改用线性扫描，避免一个高频词拖慢每次输入。
const MAX_TOKEN_CANDIDATES = 5_000;

type SegmenterLike = {
  segment(input: string): Iterable<{ segment: string }>;
};

let wordSegmenter: SegmenterLike | null | undefined;

function getWordSegmenter(): SegmenterLike | null {
  if (wordSegmenter !== undefined) return wordSegmenter;
  try {
    const Segmenter = (Intl as unknown as {
      Segmenter?: new (locale?: string, options?: { granularity: string }) => SegmenterLike;
    }).Segmenter;
    wordSegmenter = Segmenter ? new Segmenter("zh-CN", { granularity: "word" }) : null;
  } catch {
    wordSegmenter = null;
  }
  return wordSegmenter;
}

export function normalizeCostName(name: unknown): string {
  return String(name || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

function compactForToken(name: string): string {
  return name.replace(/[^\p{L}\p{N}]+/gu, "");
}

function tokenizeNormalizedName(name: string, useSegmenter: boolean): string[] {
  const compact = compactForToken(name);
  if (!compact) return [];
  const tokens = new Set<string>();
  if (useSegmenter) {
    const segmenter = getWordSegmenter();
    if (segmenter) {
      for (const part of segmenter.segment(compact)) {
        const token = part.segment.trim();
        if (token.length >= 2 || /^\d+$/.test(token)) tokens.add(token);
      }
    }
  }
  // 字母/数字连续串单独作为 token，兼容型号、规格编号。
  for (const match of compact.match(/[a-z0-9]+/g) || []) tokens.add(match);
  // 中文产品名通常较短，2-gram 能稳定覆盖分词切分不理想的情况。
  let previous = "";
  for (const char of compact) {
    if (previous) tokens.add(previous + char);
    previous = char;
  }
  return [...tokens];
}

function ensureCostTokenIndex<T extends CostSearchItem>(index: CostSearchIndex<T>): Map<string, Array<IndexedCost<T>>> {
  if (index.byToken) return index.byToken;
  const useSegmenter = index.entries.length <= SEGMENTER_ITEM_LIMIT;
  const byToken = new Map<string, Array<IndexedCost<T>>>();
  for (const entry of index.entries) {
    entry.tokens = tokenizeNormalizedName(entry.name, useSegmenter);
    for (const token of entry.tokens) {
      const posting = byToken.get(token);
      if (posting) posting.push(entry);
      else byToken.set(token, [entry]);
    }
  }
  index.byToken = byToken;
  index.useSegmenter = useSegmenter;
  return byToken;
}

function canonicalUnitPart(part: string): string {
  const value = part.trim();
  if (["㎡", "m2", "m^2", "平方米", "平米", "平方", "面积", "sqm", "squaremeter"].includes(value)) return "㎡";
  if (["m", "米"].includes(value)) return "米";
  if (["cm", "厘米"].includes(value)) return "厘米";
  if (["mm", "毫米"].includes(value)) return "毫米";
  return value;
}

// 成本库表头常见“元/㎡”“元/平方米”，产品行则是“平方米”；统一成可比较的计量单位。
export function normalizeCostUnit(unit: unknown): string {
  let value = String(unit || "项").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, "");
  value = value.replace(/[／]/g, "/");
  value = value.replace(/^(?:元|￥|¥|rmb|人民币)\/?/, "");
  if (!value) return "项";
  const parts = value.split("/");
  return parts.map(canonicalUnitPart).join("/");
}

export function sameCostUnit(productUnit: unknown, costUnit: unknown): boolean {
  return normalizeCostUnit(productUnit) === normalizeCostUnit(costUnit);
}

export function buildCostSearchIndex<T extends CostSearchItem>(
  items: T[],
  vendorOf: (item: T) => string,
): CostSearchIndex<T> {
  const entries: Array<IndexedCost<T>> = [];
  const byName = new Map<string, Array<IndexedCost<T>>>();
  const seen = new Set<string>();

  for (const item of items) {
    const vendor = String(vendorOf(item) || "").trim();
    if (!vendor) continue;
    const name = normalizeCostName(item.name);
    if (!name) continue;

    const vendorKey = vendor.toLowerCase();
    const dedupeKey = `${vendorKey}|${item.cost_unit}|${item.unit || ""}|${name}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const entry: IndexedCost<T> = {
      option: { vendor, cost: item },
      name,
      tokens: [],
      vendorKey,
    };
    entries.push(entry);

    const exact = byName.get(name);
    if (exact) exact.push(entry);
    else byName.set(name, [entry]);
  }

  return { entries, byName, byToken: null, useSegmenter: false };
}

export function exactCostMatches<T extends CostSearchItem>(
  index: CostSearchIndex<T>,
  productName: unknown,
  productUnit: unknown,
): Array<{ vendor: string; cost: T }> {
  const name = normalizeCostName(productName);
  if (!name) return [];
  return (index.byName.get(name) || [])
    .filter(({ option }) => option.cost.cost_unit > 0 && sameCostUnit(productUnit, option.cost.unit))
    .map(({ option }) => option);
}

export function searchCostOptions<T extends CostSearchItem>(
  index: CostSearchIndex<T>,
  productName: unknown,
  vendorQuery: unknown,
  productUnit: unknown,
  limit = 8,
): Array<CostSearchOption<T>> {
  const name = normalizeCostName(productName);
  const vendor = String(vendorQuery || "").trim().toLowerCase();
  if ((!name && !vendor) || limit <= 0) return [];

  const scored: Array<{ entry: IndexedCost<T>; score: number }> = [];
  const seen = new Set<string>();
  const keyOf = (entry: IndexedCost<T>) =>
    `${entry.vendorKey}|${entry.option.cost.cost_unit}|${entry.option.cost.unit || ""}|${entry.name}`;
  const canUse = (entry: IndexedCost<T>) =>
    entry.option.cost.cost_unit > 0
    && sameCostUnit(productUnit, entry.option.cost.unit)
    && (!vendor || entry.vendorKey.includes(vendor));
  const push = (entry: IndexedCost<T>, score: number) => {
    if (!canUse(entry)) return;
    const key = keyOf(entry);
    if (seen.has(key)) return;
    seen.add(key);
    scored.push({ entry, score });
  };

  if (name) {
    // 1. 完全同名，永远排在最前面。
    for (const entry of index.byName.get(name) || []) {
      push(entry, 10_000);
      if (scored.length >= limit) break;
    }

    if (scored.length < limit) {
      const byToken = ensureCostTokenIndex(index);
      const queryTokens = tokenizeNormalizedName(name, index.useSegmenter);
      const postings = queryTokens
        .map((token) => ({ token, posting: byToken.get(token) }))
        .filter((item): item is { token: string; posting: Array<IndexedCost<T>> } => Boolean(item.posting?.length))
        .sort((a, b) => a.posting.length - b.posting.length);

      const base = postings[0]?.posting || [];
      // 高频 token 或单字查询没有可用 bigram 时，退化为线性扫描并尽早截断。
      if (!base.length || base.length > MAX_TOKEN_CANDIDATES) {
        const fallbackScore = 700;
        for (const entry of index.entries) {
          if (entry.name.includes(name) || name.includes(entry.name)) {
            push(entry, entry.name.startsWith(name) ? fallbackScore + 120 : fallbackScore);
          }
          if (scored.length >= limit) break;
        }
      } else {
        const tokenSet = new Set(queryTokens);
        const total = Math.max(index.entries.length, 1);
        const idf = new Map<string, number>();
        for (const { token, posting } of postings) {
          idf.set(token, Math.log(1 + total / (1 + posting.length)));
        }
        const minMatched = Math.min(2, tokenSet.size);

        for (const entry of base) {
          let matched = 0;
          let weight = 0;
          for (const token of tokenSet) {
            if (entry.tokens.includes(token)) {
              matched += 1;
              weight += idf.get(token) || 0;
            }
          }
          if (!matched) continue;

          const contains = entry.name.includes(name);
          const reverseContains = name.includes(entry.name);
          // 只命中一个通用词时不够可靠；但明确存在子串关系时保留。
          if (!contains && !reverseContains && matched < minMatched) continue;

          let score = weight * 100 + (matched / tokenSet.size) * 60;
          if (contains) score += 800 + (entry.name.startsWith(name) ? 120 : 0);
          else if (reverseContains) score += 500;
          score -= Math.min(Math.abs(entry.name.length - name.length), 20);
          push(entry, score);
        }
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const options: Array<CostSearchOption<T>> = scored.slice(0, limit).map(({ entry }) => entry.option);

  // 用户手动输入供应商时，补齐只带供应商、不带成本价的候选。
  if (vendor && options.length < limit) {
    const seenVendors = new Set(options.map(({ vendor: value }) => value.toLowerCase()));
    for (const entry of index.entries) {
      if (options.length >= limit) break;
      if (!entry.vendorKey.includes(vendor) || seenVendors.has(entry.vendorKey)) continue;
      seenVendors.add(entry.vendorKey);
      options.push({ vendor: entry.option.vendor });
    }
  }

  return options;
}
