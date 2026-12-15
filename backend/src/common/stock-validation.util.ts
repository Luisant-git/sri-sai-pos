import { BadRequestException } from '@nestjs/common';

export interface StockValidationLine {
  productId?: number | null;
  isService?: boolean;
  quantity?: unknown;
  freeQuantity?: unknown;
}

/**
 * Validates that requested quantities (billed + free, minus any already-deducted order qty)
 * do not exceed available stock or drive product currentStock negative.
 */
export async function assertSufficientStock(
  tx: any,
  items: StockValidationLine[],
  preDeductedByProduct?: Map<number, number>,
): Promise<void> {
  const requestedByProduct = new Map<number, number>();

  for (const item of items || []) {
    if (item?.isService) continue;
    const productId = Number(item?.productId) || 0;
    if (productId <= 0) continue;
    const qty = Math.max(0, Number(item?.quantity) || 0);
    const freeQty = Math.max(0, Number(item?.freeQuantity) || 0);
    const total = Number((qty + freeQty).toFixed(4));
    if (total <= 0) continue;
    requestedByProduct.set(
      productId,
      Number(((requestedByProduct.get(productId) || 0) + total).toFixed(4)),
    );
  }

  for (const [productId, totalRequested] of requestedByProduct.entries()) {
    const alreadyDeducted = preDeductedByProduct?.get(productId) || 0;
    const netNeeded = Number((totalRequested - alreadyDeducted).toFixed(4));
    if (netNeeded <= 0) continue;

    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, currentStock: true },
    });

    if (!product) {
      throw new BadRequestException(`Product not found: ${productId}`);
    }

    const available = Number(product.currentStock) || 0;
    if (available <= 0) {
      throw new BadRequestException(`${product.name} is out of stock (Available: ${available}).`);
    }
    if (netNeeded > available) {
      throw new BadRequestException(
        `Insufficient stock for ${product.name}. Available: ${available}, Requested: ${netNeeded}.`,
      );
    }
  }
}
