import { Injectable, BadRequestException } from '@nestjs/common';
import { CreateSaleDto } from './dto/create-sale.dto';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionType } from '@prisma/client';
import { assertEditableBySettings } from '../common/invoice-edit.util';
import { assertSufficientStock } from '../common/stock-validation.util';

@Injectable()
export class SalesService {
  constructor(private prisma: PrismaService) {}

  async create(createSaleDto: CreateSaleDto, userId: number) {
    // Execute in a transaction to guarantee data integrity between sale and stock ledger
    return this.prisma.$transaction(async (tx) => {
      
      // 0. Auto-generate the correct invoice number safely inside the transaction
      const settings = await tx.settings.findUnique({ where: { id: 1 } });
      const prefix = settings?.invoicePrefix || 'INV-';

      const salesWithPrefix = await tx.sale.findMany({
        where: { invoiceNo: { startsWith: prefix } },
        select: { invoiceNo: true },
      });

      let maxNumber = 0;
      for (const s of salesWithPrefix) {
        const match = s.invoiceNo.substring(prefix.length).match(/^(\d+)/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxNumber) maxNumber = num;
        }
      }
      let nextNumber = maxNumber + 1;
      let finalInvoiceNo = `${prefix}${String(nextNumber).padStart(5, '0')}`;
      while (await tx.sale.findUnique({ where: { invoiceNo: finalInvoiceNo }, select: { id: true } })) {
        nextNumber += 1;
        finalInvoiceNo = `${prefix}${String(nextNumber).padStart(5, '0')}`;
      }

      // 1. Resolve customerId — if 0 (cash sale), use/create a "Cash Customer"
      let resolvedCustomerId = createSaleDto.customerId;
      if (!resolvedCustomerId || resolvedCustomerId === 0) {
        let cashCustomer = await tx.customer.findFirst({ where: { name: 'Cash Customer' } });
        if (!cashCustomer) {
          cashCustomer = await tx.customer.create({
            data: { name: 'Cash Customer', phone: '0000000000' },
          });
        }
        resolvedCustomerId = cashCustomer.id;
      }

      let actualUserId = Number(userId) || 0;
      const existingUser = actualUserId > 0
        ? await tx.user.findUnique({ where: { id: actualUserId }, select: { id: true } })
        : null;
      if (!existingUser) {
        const firstUser = await tx.user.findFirst({ select: { id: true } });
        if (!firstUser) throw new BadRequestException('No active user account found.');
        actualUserId = firstUser.id;
      }

      let resolvedPaymentModeId = Number(createSaleDto.paymentModeId) || 0;
      const existingPaymentMode = resolvedPaymentModeId > 0
        ? await tx.paymentMode.findUnique({ where: { id: resolvedPaymentModeId }, select: { id: true } })
        : null;
      if (!existingPaymentMode) {
        const fallbackMode = await tx.paymentMode.findFirst({ select: { id: true } });
        if (!fallbackMode) throw new BadRequestException('No payment mode configured.');
        resolvedPaymentModeId = fallbackMode.id;
      }

      const parsedDate = createSaleDto.date ? new Date(createSaleDto.date) : new Date();
      const validDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

      const sourceOrder = createSaleDto.sourceOrderId
        ? await tx.order.findUnique({
            where: { id: Number(createSaleDto.sourceOrderId) },
            include: { items: true },
          })
        : null;

      const preDeductedQtyByProduct = new Map<number, number>();
      if (sourceOrder && sourceOrder.stockDeducted && sourceOrder.status !== 'Converted') {
        for (const oi of sourceOrder.items) {
          const prev = preDeductedQtyByProduct.get(oi.productId) || 0;
          preDeductedQtyByProduct.set(
            oi.productId,
            prev + (Number(oi.quantity) || 0) + (Number(oi.freeQuantity) || 0),
          );
        }
      }

      await assertSufficientStock(tx, createSaleDto.items, preDeductedQtyByProduct);

      // 2. Create Sale and SaleItems
      const sale = await tx.sale.create({
        data: {
          invoiceNo: finalInvoiceNo,
          date: validDate,
          customerId: resolvedCustomerId,
          userId: actualUserId,
          paymentModeId: resolvedPaymentModeId,
          subtotal: createSaleDto.subtotal,
          tax: createSaleDto.tax || 0,
          discount: createSaleDto.discount || 0,
          freightCharges: createSaleDto.freightCharges || 0,
          roundOff: createSaleDto.roundOff || 0,
          grandTotal: createSaleDto.grandTotal,
          items: {
            create: createSaleDto.items.map((item) => ({
              productId: item.productId || null,
              serviceItemId: item.serviceItemId || null,
              isService: item.isService || false,
              itemName: item.itemName || null,
              quantity: item.quantity,
              freeQuantity: item.freeQuantity || 0,
              rate: item.rate,
              discount: item.discount || 0,
              tax: item.tax || 0,
              amount: item.amount,
            })),
          },
        },
        include: { items: true },
      });

      // 3. Update stock and ledger for each item (billed qty + free qty both reduce stock)
      for (const item of createSaleDto.items) {
        if (item.isService) {
          // Skip stock updates for service items
          continue;
        }

        if (!item.productId) {
          throw new BadRequestException('Product ID is required for physical products.');
        }

        const currentProduct = await tx.product.findUnique({ where: { id: item.productId } });
        if (!currentProduct) {
          throw new BadRequestException(`Product not found: ${item.productId}`);
        }

        const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
        let netStockDelta = totalQtyOut;

        if (preDeductedQtyByProduct.has(item.productId)) {
          const orderedQty = preDeductedQtyByProduct.get(item.productId) || 0;
          const usedFromOrder = Math.min(orderedQty, totalQtyOut);
          preDeductedQtyByProduct.set(item.productId, orderedQty - usedFromOrder);
          netStockDelta = Number((totalQtyOut - usedFromOrder).toFixed(4));
        }

        if (netStockDelta !== 0) {
          const updatedProduct = await tx.product.update({
            where: { id: item.productId },
            data: {
              currentStock: { decrement: netStockDelta },
            },
          });

          // Add ledger entry for any delta beyond what the Order already deducted
          await tx.stockTransaction.create({
            data: {
              date: validDate,
              productId: item.productId,
              type: TransactionType.SALE,
              quantityIn: netStockDelta < 0 ? Math.abs(netStockDelta) : 0,
              quantityOut: netStockDelta > 0 ? netStockDelta : 0,
              balance: updatedProduct.currentStock,
              reference: sale.invoiceNo,
            },
          });
        }
      }

      // Restore any unused ordered stock if quantities were reduced or items removed before billing
      for (const [prodId, unusedOrderedQty] of preDeductedQtyByProduct.entries()) {
        if (unusedOrderedQty > 0) {
          const updatedProduct = await tx.product.update({
            where: { id: prodId },
            data: { currentStock: { increment: unusedOrderedQty } },
          });
          await tx.stockTransaction.create({
            data: {
              date: validDate,
              productId: prodId,
              type: TransactionType.ORDER,
              quantityIn: unusedOrderedQty,
              quantityOut: 0,
              balance: updatedProduct.currentStock,
              reference: `${sourceOrder?.orderNo || sale.invoiceNo}-ADJ`,
            },
          });
        }
      }

      if (sourceOrder && sourceOrder.status !== 'Converted') {
        await tx.order.update({
          where: { id: sourceOrder.id },
          data: {
            status: 'Converted',
            convertedType: 'SALE',
            convertedRef: sale.invoiceNo,
          },
        });
      }

      return sale;
    });
  }

  findAll(query?: any) {
    const where: any = {};
    if (query?.fromDate || query?.toDate) {
      where.date = {};
      if (query.fromDate) where.date.gte = new Date(query.fromDate);
      if (query.toDate) {
        const toDate = new Date(query.toDate);
        toDate.setHours(23, 59, 59, 999);
        where.date.lte = toDate;
      }
    }
    if (query?.customerId) {
      where.customerId = Number(query.customerId);
    }
    if (query?.invoiceNo) {
      where.invoiceNo = { contains: query.invoiceNo, mode: 'insensitive' };
    }
    if (query?.paymentModeId) {
      where.paymentModeId = Number(query.paymentModeId);
    }

    return this.prisma.sale.findMany({
      where,
      include: {
        customer: true,
        paymentMode: true,
        user: {
          select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true }
        },
        items: {
          include: {
            product: true,
            serviceItem: true,
          }
        }
      },
      orderBy: [
        { date: 'desc' },
        { id: 'desc' }
      ],
    });
  }

  findOne(id: number) {
    return this.prisma.sale.findUnique({
      where: { id },
      include: {
        customer: true,
        paymentMode: true,
        user: {
          select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true }
        },
        items: {
          include: {
            product: {
              include: {
                unit: true
              }
            },
            serviceItem: true,
          },
        },
      },
    });
  }

  async update(id: number, updateSaleDto: any, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Locate the existing sale
      const existing = await tx.sale.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!existing) throw new BadRequestException('Sale not found');

      // 2. Enforce "Enable Invoice Editing" and edit window from Settings
      await assertEditableBySettings(tx, existing.date, 'Invoices');

      // 4. Reverse previous stock and ledger entries (billed qty + free qty)
      for (const item of existing.items) {
        if (item.isService || !item.productId) continue;

        const prevQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);

        const updatedProduct = await tx.product.update({
          where: { id: item.productId },
          data: { currentStock: { increment: prevQtyOut } },
        });

        await tx.stockTransaction.create({
          data: {
            date: new Date(),
            productId: item.productId,
            type: TransactionType.SALE_RETURN,
            quantityIn: prevQtyOut,
            quantityOut: 0,
            balance: updatedProduct.currentStock,
            reference: `Reverted during edit ${existing.invoiceNo}`,
          },
        });
      }

      // 5. Delete old sale items
      await tx.saleItem.deleteMany({ where: { saleId: id } });

      // Validate updated items against restored stock before persisting changes
      await assertSufficientStock(tx, updateSaleDto.items);

      // 6. Resolve customerId — if 0 (cash sale), use/create a "Cash Customer"
      let resolvedCustomerId = updateSaleDto.customerId;
      if (!resolvedCustomerId || resolvedCustomerId === 0) {
        let cashCustomer = await tx.customer.findFirst({ where: { name: 'Cash Customer' } });
        if (!cashCustomer) {
          cashCustomer = await tx.customer.create({
            data: { name: 'Cash Customer', phone: '0000000000' },
          });
        }
        resolvedCustomerId = cashCustomer.id;
      }

      let actualUserId = userId;
      if (actualUserId < 1) {
        const firstUser = await tx.user.findFirst();
        actualUserId = firstUser ? firstUser.id : 1;
      }

      // 7. Update sale + rebuilt items
      const updated = await tx.sale.update({
        where: { id },
        data: {
          date: new Date(updateSaleDto.date),
          customerId: resolvedCustomerId,
          userId: actualUserId,
          paymentModeId: updateSaleDto.paymentModeId,
          subtotal: updateSaleDto.subtotal,
          tax: updateSaleDto.tax || 0,
          discount: updateSaleDto.discount || 0,
          freightCharges: updateSaleDto.freightCharges || 0,
          roundOff: updateSaleDto.roundOff || 0,
          grandTotal: updateSaleDto.grandTotal,
          items: {
            create: updateSaleDto.items.map((item: any) => ({
              productId: item.productId || null,
              serviceItemId: item.serviceItemId || null,
              isService: item.isService || false,
              itemName: item.itemName || null,
              quantity: item.quantity,
              freeQuantity: item.freeQuantity || 0,
              rate: item.rate,
              discount: item.discount || 0,
              tax: item.tax || 0,
              amount: item.amount,
            })),
          },
        },
        include: { items: true },
      });

      // 8. Apply new stock deductions and ledger entries (billed qty + free qty)
      for (const item of updateSaleDto.items) {
        if (item.isService || !item.productId) continue;

        const currentProduct = await tx.product.findUnique({ where: { id: item.productId } });
        if (!currentProduct) throw new BadRequestException(`Product not found: ${item.productId}`);

        const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);

        const updatedProduct = await tx.product.update({
          where: { id: item.productId },
          data: { currentStock: { decrement: totalQtyOut } },
        });

        await tx.stockTransaction.create({
          data: {
            date: new Date(updateSaleDto.date),
            productId: item.productId,
            type: TransactionType.SALE,
            quantityIn: 0,
            quantityOut: totalQtyOut,
            balance: updatedProduct.currentStock,
            reference: existing.invoiceNo,
          },
        });
      }

      return updated;
    });
  }

  async getNextInvoiceNo() {
    const settings = await this.prisma.settings.findUnique({ where: { id: 1 } });
    const prefix = settings?.invoicePrefix || 'INV-';

    const lastSale = await this.prisma.sale.findFirst({
      orderBy: { invoiceNo: 'desc' },
      select: { invoiceNo: true },
    });

    let nextNumber = 1;
    if (lastSale && lastSale.invoiceNo.startsWith(prefix)) {
      const remainingStr = lastSale.invoiceNo.substring(prefix.length);
      const match = remainingStr.match(/^(\d+)/);
      if (match && !isNaN(parseInt(match[1], 10))) {
        nextNumber = parseInt(match[1], 10) + 1;
      }
    }
    
    return `${prefix}${String(nextNumber).padStart(5, '0')}`;
  }

  async remove(id: number) {
    return this.prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findUnique({
        where: { id },
        include: { items: true }
      });

      if (!sale) {
        throw new BadRequestException('Sale not found');
      }

      // 1. Reverse stock and ledger (billed qty + free qty)
      for (const item of sale.items) {
        if (item.isService || !item.productId) continue;

        const prevQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);

        const updatedProduct = await tx.product.update({
          where: { id: item.productId },
          data: {
            currentStock: { increment: prevQtyOut },
          },
        });

        // Add reverting ledger entry
        await tx.stockTransaction.create({
          data: {
            date: new Date(),
            productId: item.productId,
            type: TransactionType.SALE_RETURN,
            quantityIn: prevQtyOut,
            quantityOut: 0,
            balance: updatedProduct.currentStock,
            reference: `Reverted ${sale.invoiceNo}`,
          },
        });
      }

      // 2. Delete Sale Items
      await tx.saleItem.deleteMany({
        where: { saleId: id },
      });

      // 3. Delete Sale
      return tx.sale.delete({
        where: { id },
      });
    });
  }
}
