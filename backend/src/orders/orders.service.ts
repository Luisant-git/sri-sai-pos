import { Injectable, BadRequestException, ForbiddenException } from '@nestjs/common';
import { TransactionType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { assertSufficientStock } from '../common/stock-validation.util';

@Injectable()
export class OrdersService {
  constructor(private prisma: PrismaService) {}

  private async resolveCustomerId(tx: any, customerId?: number): Promise<number> {
    const numId = Number(customerId) || 0;
    if (numId > 0) {
      const exists = await tx.customer.findUnique({ where: { id: numId }, select: { id: true } });
      if (exists) return exists.id;
    }
    let cashCustomer = await tx.customer.findFirst({ where: { name: 'Cash Customer' } });
    if (!cashCustomer) {
      cashCustomer = await tx.customer.create({
        data: { name: 'Cash Customer', phone: '0000000000' },
      });
    }
    return cashCustomer.id;
  }

  private async resolveUser(tx: any, userId?: number): Promise<{ id: number; vehicleNo: string | null }> {
    const numId = Number(userId) || 0;
    if (numId > 0) {
      const exists = await tx.user.findUnique({
        where: { id: numId },
        select: { id: true, vehicleNo: true },
      });
      if (exists) return exists;
    }
    const firstUser = await tx.user.findFirst({ select: { id: true, vehicleNo: true } });
    if (!firstUser) {
      throw new BadRequestException('No active user account found.');
    }
    return firstUser;
  }

  private async resolvePaymentModeId(tx: any, paymentModeId?: number, paymentType?: string): Promise<number> {
    const numId = Number(paymentModeId) || 0;
    if (numId > 0) {
      const exists = await tx.paymentMode.findUnique({ where: { id: numId }, select: { id: true } });
      if (exists) return exists.id;
    }

    const desiredName = (paymentType || '').trim();
    if (desiredName) {
      const matched = await tx.paymentMode.findFirst({
        where: { name: { equals: desiredName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (matched) return matched.id;

      // Auto-create standard payment modes like Cash / Credit if not yet in master
      if (desiredName.toLowerCase() === 'cash' || desiredName.toLowerCase() === 'credit') {
        const created = await tx.paymentMode.create({
          data: {
            name: desiredName.charAt(0).toUpperCase() + desiredName.slice(1).toLowerCase(),
            description: 'Auto-created from Order Taking',
          },
          select: { id: true },
        });
        return created.id;
      }
    }

    const cashMode = await tx.paymentMode.findFirst({
      where: { name: { equals: 'Cash', mode: 'insensitive' } },
      select: { id: true },
    });
    if (cashMode) return cashMode.id;

    const firstMode = await tx.paymentMode.findFirst({ select: { id: true } });
    if (!firstMode) {
      throw new BadRequestException('No payment mode configured.');
    }
    return firstMode.id;
  }

  private async resolveUniqueOrderNo(tx: any, requestedNo?: string): Promise<string> {
    const trimmed = (requestedNo || '').trim();
    if (trimmed && trimmed !== 'Generating...') {
      const existing = await tx.order.findUnique({
        where: { orderNo: trimmed },
        select: { id: true },
      });
      if (!existing) return trimmed;
    }

    const prefix = 'ORD-';
    const allOrders = await tx.order.findMany({
      where: { orderNo: { startsWith: prefix } },
      select: { orderNo: true },
    });

    let maxNumber = 0;
    for (const o of allOrders) {
      const match = o.orderNo.substring(prefix.length).match(/^(\d+)/);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (!isNaN(parsed) && parsed > maxNumber) {
          maxNumber = parsed;
        }
      }
    }

    let nextNumber = maxNumber + 1;
    while (true) {
      const candidate = `${prefix}${String(nextNumber).padStart(5, '0')}`;
      const conflict = await tx.order.findUnique({
        where: { orderNo: candidate },
        select: { id: true },
      });
      if (!conflict) return candidate;
      nextNumber += 1;
    }
  }

  async create(createOrderDto: CreateOrderDto, userId: number) {
    if (!createOrderDto.items || createOrderDto.items.length === 0) {
      throw new BadRequestException('Order must contain at least one product.');
    }

    return this.prisma.$transaction(async (tx) => {
      const finalOrderNo = await this.resolveUniqueOrderNo(tx, createOrderDto.orderNo);
      const resolvedCustomerId = await this.resolveCustomerId(tx, createOrderDto.customerId);
      const resolvedUser = await this.resolveUser(tx, userId);
      const actualUserId = resolvedUser.id;
      const resolvedVehicleNo = createOrderDto.vehicleNo?.trim() || resolvedUser.vehicleNo || null;
      const resolvedPaymentModeId = await this.resolvePaymentModeId(
        tx,
        createOrderDto.paymentModeId,
        createOrderDto.paymentType,
      );

      const parsedDate = createOrderDto.date ? new Date(createOrderDto.date) : new Date();
      const validDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
      const orderType = createOrderDto.orderType === 'ESTIMATION' ? 'ESTIMATION' : 'SALE';
      const shouldDeductStock = orderType === 'SALE';

      for (const item of createOrderDto.items) {
        const prod = await tx.product.findUnique({
          where: { id: Number(item.productId) },
          select: { id: true, name: true, currentStock: true },
        });
        if (!prod) {
          throw new BadRequestException(`Product not found: ${item.productId}`);
        }
        const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
        if (totalQtyOut <= 0) {
          throw new BadRequestException(`Quantity must be greater than 0 for ${prod.name}.`);
        }
        if (shouldDeductStock && Number(prod.currentStock) < totalQtyOut) {
          throw new BadRequestException(
            `Insufficient stock for ${prod.name}. Available: ${Number(prod.currentStock)}`,
          );
        }
      }

      const order = await tx.order.create({
        data: {
          orderNo: finalOrderNo,
          date: validDate,
          customerId: resolvedCustomerId,
          userId: actualUserId,
          vehicleNo: resolvedVehicleNo,
          paymentModeId: resolvedPaymentModeId,
          orderType,
          status: 'Pending',
          stockDeducted: shouldDeductStock,
          subtotal: Number(createOrderDto.subtotal) || 0,
          discount: Number(createOrderDto.discount) || 0,
          tax: Number(createOrderDto.tax) || 0,
          grandTotal: Number(createOrderDto.grandTotal) || 0,
          notes: createOrderDto.notes || null,
          items: {
            create: createOrderDto.items.map((item) => ({
              productId: Number(item.productId),
              quantity: Number(item.quantity) || 0,
              freeQuantity: Number(item.freeQuantity) || 0,
              rate: Number(item.rate) || 0,
              discount: Number(item.discount) || 0,
              tax: Number(item.tax) || 0,
              amount: Number(item.amount) || 0,
            })),
          },
        },
        include: {
          customer: true,
          paymentMode: true,
          user: { select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
          items: {
            include: {
              product: { include: { unit: true } },
            },
          },
        },
      });

      // Immediately reduce product stock and record stock ledger entry for SALE orders only
      if (shouldDeductStock) {
        for (const item of createOrderDto.items) {
          const prodId = Number(item.productId);
          const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
          const updatedProduct = await tx.product.update({
            where: { id: prodId },
            data: { currentStock: { decrement: totalQtyOut } },
          });
          await tx.stockTransaction.create({
            data: {
              date: validDate,
              productId: prodId,
              type: TransactionType.ORDER,
              quantityIn: 0,
              quantityOut: totalQtyOut,
              balance: updatedProduct.currentStock,
              reference: order.orderNo,
            },
          });
        }
      }

      return tx.order.findUnique({
        where: { id: order.id },
        include: {
          customer: true,
          paymentMode: true,
          user: { select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
          items: {
            include: {
              product: { include: { unit: true } },
            },
          },
        },
      });
    });
  }

  async getNextOrderNo(): Promise<string> {
    return this.resolveUniqueOrderNo(this.prisma);
  }

  findAll(query?: any) {
    const where: any = {};
    if (query?.orderType && (query.orderType === 'SALE' || query.orderType === 'ESTIMATION')) {
      where.orderType = query.orderType;
    }
    if (query?.status) {
      where.status = query.status;
    }
    if (query?.customerId) {
      where.customerId = Number(query.customerId);
    }
    if (query?.userId && Number(query.userId) > 0) {
      where.userId = Number(query.userId);
    }
    if (query?.vehicleNo) {
      where.vehicleNo = query.vehicleNo;
    }
    if (query?.fromDate || query?.toDate) {
      where.date = {};
      if (query.fromDate) where.date.gte = new Date(query.fromDate);
      if (query.toDate) where.date.lte = new Date(query.toDate);
    }

    return this.prisma.order.findMany({
      where,
      include: {
        customer: true,
        paymentMode: true,
        user: { select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
        items: {
          include: {
            product: { include: { unit: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: number) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        customer: true,
        paymentMode: true,
        user: { select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
        items: {
          include: {
            product: { include: { unit: true } },
          },
        },
      },
    });
    if (!order) {
      throw new BadRequestException('Order not found');
    }
    return order;
  }

  async updateOrder(id: number, updateOrderDto: CreateOrderDto, actingUserId: number) {
    if (!updateOrderDto.items || updateOrderDto.items.length === 0) {
      throw new BadRequestException('Order must contain at least one product.');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!existing) {
        throw new BadRequestException('Order not found');
      }
      if (existing.status === 'Converted' || existing.status === 'Cancelled') {
        throw new BadRequestException('Converted or cancelled orders cannot be edited.');
      }

      if (actingUserId > 0 && Number(existing.userId) !== Number(actingUserId)) {
        const actor = await tx.user.findUnique({
          where: { id: actingUserId },
          include: { role: true },
        });
        const perms: string[] = Array.isArray(actor?.role?.permissions) ? actor.role.permissions : [];
        const isAdmin =
          perms.includes('ALL') ||
          ['admin', 'developer'].includes(String(actor?.role?.name || '').toLowerCase());
        if (!isAdmin) {
          throw new ForbiddenException('You can only edit your own pending orders.');
        }
      }

      // 1. Restore previously deducted stock for this order before re-validating
      if (existing.stockDeducted) {
        for (const oldItem of existing.items) {
          const totalRestore = (Number(oldItem.quantity) || 0) + (Number(oldItem.freeQuantity) || 0);
          if (totalRestore > 0) {
            const restoredProd = await tx.product.update({
              where: { id: oldItem.productId },
              data: { currentStock: { increment: totalRestore } },
            });
            await tx.stockTransaction.create({
              data: {
                date: new Date(),
                productId: oldItem.productId,
                type: TransactionType.ORDER,
                quantityIn: totalRestore,
                quantityOut: 0,
                balance: restoredProd.currentStock,
                reference: `${existing.orderNo}-EDIT-REV`,
              },
            });
          }
        }
      }

      const orderType = updateOrderDto.orderType === 'ESTIMATION' ? 'ESTIMATION' : 'SALE';
      const shouldDeductStock = orderType === 'SALE';

      // 2. Validate new item quantities against restored stock (for SALE orders)
      for (const item of updateOrderDto.items) {
        const prod = await tx.product.findUnique({
          where: { id: Number(item.productId) },
          select: { id: true, name: true, currentStock: true },
        });
        if (!prod) {
          throw new BadRequestException(`Product not found: ${item.productId}`);
        }
        const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
        if (totalQtyOut <= 0) {
          throw new BadRequestException(`Quantity must be greater than 0 for ${prod.name}.`);
        }
        if (shouldDeductStock && Number(prod.currentStock) < totalQtyOut) {
          throw new BadRequestException(
            `Insufficient stock for ${prod.name}. Available: ${Number(prod.currentStock)}`,
          );
        }
      }

      const resolvedCustomerId = await this.resolveCustomerId(tx, updateOrderDto.customerId);
      const resolvedPaymentModeId = await this.resolvePaymentModeId(
        tx,
        updateOrderDto.paymentModeId,
        updateOrderDto.paymentType,
      );

      // 3. Replace items and update order header
      await tx.orderItem.deleteMany({ where: { orderId: id } });

      const updated = await tx.order.update({
        where: { id },
        data: {
          customerId: resolvedCustomerId,
          paymentModeId: resolvedPaymentModeId,
          orderType,
          stockDeducted: shouldDeductStock,
          subtotal: Number(updateOrderDto.subtotal) || 0,
          discount: Number(updateOrderDto.discount) || 0,
          tax: Number(updateOrderDto.tax) || 0,
          grandTotal: Number(updateOrderDto.grandTotal) || 0,
          notes: updateOrderDto.notes !== undefined ? updateOrderDto.notes || null : existing.notes,
          items: {
            create: updateOrderDto.items.map((item) => ({
              productId: Number(item.productId),
              quantity: Number(item.quantity) || 0,
              freeQuantity: Number(item.freeQuantity) || 0,
              rate: Number(item.rate) || 0,
              discount: Number(item.discount) || 0,
              tax: Number(item.tax) || 0,
              amount: Number(item.amount) || 0,
            })),
          },
        },
        include: {
          customer: true,
          paymentMode: true,
          user: { select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
          items: {
            include: {
              product: { include: { unit: true } },
            },
          },
        },
      });

      // 4. Deduct updated quantities & record StockTransaction for SALE orders only
      if (shouldDeductStock) {
        for (const item of updateOrderDto.items) {
          const prodId = Number(item.productId);
          const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
          const decrementedProd = await tx.product.update({
            where: { id: prodId },
            data: { currentStock: { decrement: totalQtyOut } },
          });
          await tx.stockTransaction.create({
            data: {
              date: new Date(),
              productId: prodId,
              type: TransactionType.ORDER,
              quantityIn: 0,
              quantityOut: totalQtyOut,
              balance: decrementedProd.currentStock,
              reference: `${existing.orderNo}-EDIT`,
            },
          });
        }
      }

      return updated;
    });
  }

  async updateStatus(id: number, status: string, convertedType?: string, convertedRef?: string) {
    return this.prisma.order.update({
      where: { id },
      data: {
        status,
        ...(convertedType !== undefined ? { convertedType } : {}),
        ...(convertedRef !== undefined ? { convertedRef } : {}),
      },
      include: {
        customer: true,
        paymentMode: true,
        user: { select: { id: true, name: true, username: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
        items: {
          include: {
            product: { include: { unit: true } },
          },
        },
      },
    });
  }

  async remove(id: number) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!order) {
        throw new BadRequestException('Order not found');
      }

      // Restore stock only if this order deducted stock and was not yet converted
      if (order.stockDeducted && order.status !== 'Converted') {
        for (const item of order.items) {
          const totalRestore = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
          if (totalRestore > 0) {
            const updatedProduct = await tx.product.update({
              where: { id: item.productId },
              data: { currentStock: { increment: totalRestore } },
            });
            await tx.stockTransaction.create({
              data: {
                date: new Date(),
                productId: item.productId,
                type: TransactionType.ORDER,
                quantityIn: totalRestore,
                quantityOut: 0,
                balance: updatedProduct.currentStock,
                reference: `${order.orderNo}-CANCEL`,
              },
            });
          }
        }
      }

      return tx.order.delete({ where: { id } });
    });
  }

  async getStockSummaryReport(query?: {
    date?: string;
    fromDate?: string;
    toDate?: string;
    all?: string;
    orderType?: string;
    status?: string;
    userId?: string;
    vehicleNo?: string;
  }) {
    const where: any = {
      status: { not: 'Cancelled' },
    };

    let ymd = '';
    if (query?.fromDate || query?.toDate) {
      where.date = {};
      if (query.fromDate) {
        where.date.gte = new Date(`${query.fromDate}T00:00:00.000Z`);
      }
      if (query.toDate) {
        where.date.lte = new Date(`${query.toDate}T23:59:59.999Z`);
      }
      ymd = query.fromDate || query.toDate || '';
    } else if (query?.all !== 'true') {
      const targetDate = query?.date ? new Date(query.date) : new Date();
      const validDate = isNaN(targetDate.getTime()) ? new Date() : targetDate;
      ymd = validDate.toISOString().split('T')[0];
      where.date = {
        gte: new Date(`${ymd}T00:00:00.000Z`),
        lte: new Date(`${ymd}T23:59:59.999Z`),
      };
    }

    if (query?.orderType && (query.orderType === 'SALE' || query.orderType === 'ESTIMATION')) {
      where.orderType = query.orderType;
    }
    if (query?.status && query.status !== 'ALL') {
      where.status = query.status;
    }
    if (query?.userId && Number(query.userId) > 0) {
      where.userId = Number(query.userId);
    }
    if (query?.vehicleNo) {
      where.vehicleNo = query.vehicleNo;
    }

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        items: {
          include: {
            product: { include: { unit: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const map = new Map<
      number,
      {
        productId: number;
        productName: string;
        productCode: string;
        unit: string;
        currentStock: number;
        totalQuantity: number;
        totalFreeQuantity: number;
        totalOverallQty: number;
        totalAmount: number;
        orderIds: Set<number>;
      }
    >();

    for (const order of orders) {
      for (const item of order.items) {
        const prodId = Number(item.productId);
        const qty = Number(item.quantity) || 0;
        const freeQty = Number(item.freeQuantity) || 0;
        const amt = Number(item.amount) || 0;

        if (!map.has(prodId)) {
          map.set(prodId, {
            productId: prodId,
            productName: item.product?.name || `Product #${prodId}`,
            productCode: item.product?.code || '',
            unit: item.product?.unit?.shortCode || item.product?.unit?.name || 'Nos',
            currentStock: Number(item.product?.currentStock || 0),
            totalQuantity: 0,
            totalFreeQuantity: 0,
            totalOverallQty: 0,
            totalAmount: 0,
            orderIds: new Set<number>(),
          });
        }

        const entry = map.get(prodId)!;
        entry.totalQuantity = Number((entry.totalQuantity + qty).toFixed(2));
        entry.totalFreeQuantity = Number((entry.totalFreeQuantity + freeQty).toFixed(2));
        entry.totalOverallQty = Number((entry.totalOverallQty + qty + freeQty).toFixed(2));
        entry.totalAmount = Number((entry.totalAmount + amt).toFixed(2));
        entry.orderIds.add(order.id);
      }
    }

    const items = Array.from(map.values())
      .map(({ orderIds, ...rest }) => ({
        ...rest,
        orderCount: orderIds.size,
      }))
      .sort((a, b) => b.totalOverallQty - a.totalOverallQty);

    const summary = {
      date: ymd,
      totalOrders: orders.length,
      totalProducts: items.length,
      totalQuantity: Number(items.reduce((s, i) => s + i.totalQuantity, 0).toFixed(2)),
      totalFreeQuantity: Number(items.reduce((s, i) => s + i.totalFreeQuantity, 0).toFixed(2)),
      totalOverallQty: Number(items.reduce((s, i) => s + i.totalOverallQty, 0).toFixed(2)),
      totalAmount: Number(orders.reduce((s, o) => s + Number(o.grandTotal || 0), 0).toFixed(2)),
    };

    return { summary, items };
  }

  private async getNextInvoiceNo(tx: any): Promise<string> {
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
    while (true) {
      const candidate = `${prefix}${String(nextNumber).padStart(5, '0')}`;
      const conflict = await tx.sale.findUnique({ where: { invoiceNo: candidate }, select: { id: true } });
      if (!conflict) return candidate;
      nextNumber += 1;
    }
  }

  private async getNextEstimationNo(tx: any): Promise<string> {
    const prefix = 'EST-';
    const allEsts = await tx.estimation.findMany({
      where: { estimationNo: { startsWith: prefix } },
      select: { estimationNo: true },
    });
    let maxNumber = 0;
    for (const est of allEsts) {
      const match = est.estimationNo.substring(prefix.length).match(/^(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNumber) maxNumber = num;
      }
    }
    let nextNumber = maxNumber + 1;
    while (true) {
      const candidate = `${prefix}${String(nextNumber).padStart(5, '0')}`;
      const conflict = await tx.estimation.findUnique({ where: { estimationNo: candidate }, select: { id: true } });
      if (!conflict) return candidate;
      nextNumber += 1;
    }
  }

  async bulkConvertToSale(orderIds: number[], userId: number) {
    const ids = (orderIds || []).map(Number).filter((id) => id > 0);
    if (ids.length === 0) {
      throw new BadRequestException('Select at least one order to convert.');
    }

    return this.prisma.$transaction(async (tx) => {
      const orders = await tx.order.findMany({
        where: { id: { in: ids }, status: { not: 'Converted' } },
        include: { items: true },
        orderBy: { id: 'asc' },
      });

      if (orders.length === 0) {
        throw new BadRequestException('No pending orders found to convert.');
      }

      const converted: any[] = [];
      for (const order of orders) {
        const invoiceNo = await this.getNextInvoiceNo(tx);
        const resolvedCustomerId = await this.resolveCustomerId(tx, order.customerId);
        const resolvedUserId = (await this.resolveUser(tx, order.userId || userId)).id;
        const resolvedPaymentModeId = await this.resolvePaymentModeId(tx, order.paymentModeId || undefined);
        const saleDate = new Date();

        const sale = await tx.sale.create({
          data: {
            invoiceNo,
            date: saleDate,
            customerId: resolvedCustomerId,
            userId: resolvedUserId,
            paymentModeId: resolvedPaymentModeId,
            subtotal: order.subtotal,
            tax: order.tax,
            discount: order.discount,
            freightCharges: 0,
            roundOff: 0,
            grandTotal: order.grandTotal,
            items: {
              create: order.items.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
                freeQuantity: item.freeQuantity,
                rate: item.rate,
                discount: item.discount,
                tax: item.tax,
                amount: item.amount,
              })),
            },
          },
        });

        // Skip deducting stock if this order already deducted stock on creation
        if (!order.stockDeducted) {
          await assertSufficientStock(tx, order.items);
          for (const item of order.items) {
            const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
            const updatedProduct = await tx.product.update({
              where: { id: item.productId },
              data: { currentStock: { decrement: totalQtyOut } },
            });
            await tx.stockTransaction.create({
              data: {
                date: saleDate,
                productId: item.productId,
                type: TransactionType.SALE,
                quantityIn: 0,
                quantityOut: totalQtyOut,
                balance: updatedProduct.currentStock,
                reference: sale.invoiceNo,
              },
            });
          }
        }

        await tx.order.update({
          where: { id: order.id },
          data: {
            status: 'Converted',
            convertedType: 'SALE',
            convertedRef: sale.invoiceNo,
          },
        });

        converted.push({ orderId: order.id, orderNo: order.orderNo, saleId: sale.id, invoiceNo: sale.invoiceNo });
      }

      return { count: converted.length, converted };
    });
  }

  async bulkConvertToEstimation(orderIds: number[], userId: number) {
    const ids = (orderIds || []).map(Number).filter((id) => id > 0);
    if (ids.length === 0) {
      throw new BadRequestException('Select at least one order to convert.');
    }

    return this.prisma.$transaction(async (tx) => {
      const settings = await tx.settings.findUnique({ where: { id: 1 } });
      const orders = await tx.order.findMany({
        where: { id: { in: ids }, status: { not: 'Converted' } },
        include: { items: true },
        orderBy: { id: 'asc' },
      });

      if (orders.length === 0) {
        throw new BadRequestException('No pending orders found to convert.');
      }

      const converted: any[] = [];
      for (const order of orders) {
        const estimationNo = await this.getNextEstimationNo(tx);
        const resolvedCustomerId = await this.resolveCustomerId(tx, order.customerId);
        const resolvedUserId = (await this.resolveUser(tx, order.userId || userId)).id;
        const resolvedPaymentModeId = await this.resolvePaymentModeId(tx, order.paymentModeId || undefined);
        const estDate = new Date();

        const estimation = await tx.estimation.create({
          data: {
            estimationNo,
            date: estDate,
            customerId: resolvedCustomerId,
            userId: resolvedUserId,
            paymentModeId: resolvedPaymentModeId,
            subtotal: order.subtotal,
            discount: order.discount,
            grandTotal: order.grandTotal,
            stockMaintained: Boolean(settings?.estimationStockMaintain || order.stockDeducted),
            items: {
              create: order.items.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
                freeQuantity: item.freeQuantity,
                rate: item.rate,
                discount: item.discount,
                amount: item.amount,
              })),
            },
          },
        });

        if (settings?.estimationStockMaintain && !order.stockDeducted) {
          await assertSufficientStock(tx, order.items);
          for (const item of order.items) {
            const totalQtyOut = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
            const updatedProduct = await tx.product.update({
              where: { id: item.productId },
              data: { currentStock: { decrement: totalQtyOut } },
            });
            await tx.stockTransaction.create({
              data: {
                date: estDate,
                productId: item.productId,
                type: TransactionType.ESTIMATION,
                quantityIn: 0,
                quantityOut: totalQtyOut,
                balance: updatedProduct.currentStock,
                reference: estimation.estimationNo,
              },
            });
          }
        }

        await tx.order.update({
          where: { id: order.id },
          data: {
            status: 'Converted',
            convertedType: 'ESTIMATION',
            convertedRef: estimation.estimationNo,
          },
        });

        converted.push({ orderId: order.id, orderNo: order.orderNo, estimationId: estimation.id, estimationNo: estimation.estimationNo });
      }

      return { count: converted.length, converted };
    });
  }
}

