export function orderLineAmount(quantity: unknown, unitPrice: unknown): number {
  return Math.round(Number(quantity || 0) * Number(unitPrice || 0) * 100) / 100;
}

export type OrderAdvanceScope = 'line' | 'extras';

export function orderExtraCostAmount(extra: Record<string, unknown>): number {
  return String(extra.amount ?? '').trim() ? orderLineAmount(1, extra.amount) : orderLineAmount(extra.quantity ?? 1, extra.unit_price);
}

export function orderAdvanceAmount(product: Record<string, unknown>): number {
  const extrasOnly = product.advance_scope === 'extras';
  const extras = Array.isArray(product.extra_costs) ? product.extra_costs : [];
  const extraCents = extras.reduce((sum, cost) => {
    if (extrasOnly && cost.included_in_advance !== true) return sum;
    return sum + Math.round(orderExtraCostAmount(cost) * 100);
  }, 0);
  return (extraCents + (extrasOnly ? 0 : Math.round(orderLineAmount(product.quantity, product.cost_unit) * 100))) / 100;
}

export function hasProductDetails(row: Record<string, unknown>): boolean {
  const text = (value: unknown) => String(value ?? '').trim();
  return Boolean(
    text(row.specification) || text(row.remark) || text(row.vendor) || row.catalog_id || row.cost_catalog_id || row.advance ||
    (text(row.quantity) && Number(row.quantity) !== 1) || (text(row.unit) && row.unit !== '项') ||
    Number(row.unit_price) || Number(row.cost_unit) ||
    (Array.isArray(row.extra_costs) && row.extra_costs.some((extra) =>
      extra && (text(extra.name) || text(extra.vendor) || text(extra.amount) || Number(extra.unit_price))
    ))
  );
}

export function pairOrderCosts<Product extends { line_id?: string; name?: string }, Cost extends { product_line_id?: string; name?: string }>(products: Product[], costs: Cost[]) {
  const pending = [...costs];
  const nameKey = (name?: string) => String(name || '').trim().toLowerCase();
  const pairs = products.map((product) => {
    const name = nameKey(product.name);
    const index = pending.findIndex((cost) => cost.product_line_id && cost.product_line_id === product.line_id);
    const match = index >= 0 ? index : pending.findIndex((cost) => !cost.product_line_id && name && nameKey(cost.name) === name);
    return { product, cost: match >= 0 ? pending.splice(match, 1)[0] : undefined };
  });
  return { pairs, remaining: pending };
}
