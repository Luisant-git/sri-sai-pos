export interface StockCheckItem {
  productId?: number | string;
  quantity?: number | string;
  freeQuantity?: number | string;
  isService?: boolean;
}

/**
 * Returns effective available stock for a product, adding back any quantity
 * already deducted by the record being edited or a pre-deducted source order.
 */
export const getAvailableProductStock = (
  product: { currentStock?: number | string } | undefined,
  extraRestoredQty: number = 0,
): number => {
  const base = Number(product?.currentStock ?? 0) || 0;
  return Number((base + (Number(extraRestoredQty) || 0)).toFixed(4));
};

/**
 * Aggregates total requested quantity (billed + free) per physical product across rows.
 */
export const getRequestedQtyByProduct = (items: StockCheckItem[]): Map<number, number> => {
  const totals = new Map<number, number>();
  for (const item of items || []) {
    if (item?.isService) continue;
    const prodId = Number(item?.productId) || 0;
    if (prodId <= 0) continue;
    const qty = Math.max(0, Number(item?.quantity) || 0);
    const freeQty = Math.max(0, Number(item?.freeQuantity) || 0);
    totals.set(prodId, Number(((totals.get(prodId) || 0) + qty + freeQty).toFixed(4)));
  }
  return totals;
};

/**
 * Validates physical items against available stock across all rows.
 * Returns the first error message, or null when valid.
 */
export const validateItemsStock = (
  items: StockCheckItem[],
  products: any[],
  getAvailableStock: (productId: number) => number,
): string | null => {
  const requestedByProduct = getRequestedQtyByProduct(items);
  for (const [productId, requestedQty] of requestedByProduct.entries()) {
    const product = products.find((p: any) => Number(p.id) === productId);
    const available = getAvailableStock(productId);
    const label = product?.name || `Product #${productId}`;
    if (available <= 0) {
      return `${label} is Out of Stock (Available: ${available}).`;
    }
    if (requestedQty > available) {
      return `Insufficient stock for ${label}. Available: ${available}, Entered: ${requestedQty}.`;
    }
  }
  return null;
};
