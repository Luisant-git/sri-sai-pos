import { Injectable, BadRequestException } from '@nestjs/common';
import { CreateEstimationDto } from './dto/create-estimation.dto';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionType } from '@prisma/client';
import { assertEditableBySettings } from '../common/invoice-edit.util';
import { assertSufficientStock } from '../common/stock-validation.util';

@Injectable()
export class EstimationsService {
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

  private async resolveUserId(tx: any, userId?: number): Promise<number> {
    const numId = Number(userId) || 0;
    if (numId > 0) {
      const exists = await tx.user.findUnique({ where: { id: numId }, select: { id: true } });
      if (exists) return exists.id;
    }
    const firstUser = await tx.user.findFirst({ select: { id: true } });
    if (!firstUser) {
      throw new BadRequestException('No active user account found.');
    }
    return firstUser.id;
  }

  private async resolvePaymentModeId(tx: any, paymentModeId?: number): Promise<number> {
    const numId = Number(paymentModeId) || 0;
    if (numId > 0) {
      const exists = await tx.paymentMode.findUnique({ where: { id: numId }, select: { id: true } });
      if (exists) return exists.id;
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

  private async resolveUniqueEstimationNo(tx: any, requestedNo?: string): Promise<string> {
    const trimmed = (requestedNo || '').trim();
    if (trimmed && trimmed !== 'Generating...') {
      const existing = await tx.estimation.findUnique({
        where: { estimationNo: trimmed },
        select: { id: true },
      });
      if (!existing) return trimmed;
    }

    const prefix = 'EST-';
    const allEsts = await tx.estimation.findMany({
      where: { estimationNo: { startsWith: prefix } },
      select: { estimationNo: true },
    });

    let maxNumber = 0;
    for (const est of allEsts) {
      const match = est.estimationNo.substring(prefix.length).match(/^(\d+)/);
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
      const conflict = await tx.estimation.findUnique({
        where: { estimationNo: candidate },
        select: { id: true },
      });
      if (!conflict) return candidate;
      nextNumber += 1;
    }
  }

  async create(createEstimationDto: CreateEstimationDto, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      const settings = await tx.settings.findUnique({ where: { id: 1 } });
      const finalEstimationNo = await this.resolveUniqueEstimationNo(tx, createEstimationDto.estimationNo);
      const resolvedCustomerId = await this.resolveCustomerId(tx, createEstimationDto.customerId);
      const actualUserId = await this.resolveUserId(tx, userId);
      const resolvedPaymentModeId = await this.resolvePaymentModeId(tx, createEstimationDto.paymentModeId);

      for (const item of createEstimationDto.items) {
        const prod = await tx.product.findUnique({ where: { id: Number(item.productId) }, select: { id: true } });
        if (!prod) {
          throw new BadRequestException(`Product not found: ${item.productId}`);
        }
      }

      const parsedDate = createEstimationDto.date ? new Date(createEstimationDto.date) : new Date();
      const validDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

      const sourceOrder = createEstimationDto.sourceOrderId
        ? await tx.order.findUnique({
            where: { id: Number(createEstimationDto.sourceOrderId) },
            include: { items: true },
          })
        : null;

      if (settings?.estimationStockMaintain && !(sourceOrder && sourceOrder.stockDeducted)) {
        await assertSufficientStock(tx, createEstimationDto.items);
      }

      // 1. Create Estimation and EstimationItems
      const estimation = await tx.estimation.create({
        data: {
          estimationNo: finalEstimationNo,
          date: validDate,
          customerId: resolvedCustomerId,
          userId: actualUserId,
          paymentModeId: resolvedPaymentModeId,
          subtotal: Number(createEstimationDto.subtotal) || 0,
          discount: Number(createEstimationDto.discount) || 0,
          grandTotal: Number(createEstimationDto.grandTotal) || 0,
          stockMaintained: Boolean(settings?.estimationStockMaintain || sourceOrder?.stockDeducted),
          items: {
            create: createEstimationDto.items.map((item) => ({
              productId: Number(item.productId),
              quantity: Number(item.quantity) || 0,
              freeQuantity: Number(item.freeQuantity) || 0,
              rate: Number(item.rate) || 0,
              discount: Number(item.discount) || 0,
              amount: Number(item.amount) || 0,
            })),
          },
        },
        include: { items: true },
      });

      // 2. Conditionally update stock if estimationStockMaintain is true and not already deducted by Order
      if (settings?.estimationStockMaintain && !(sourceOrder && sourceOrder.stockDeducted)) {
        for (const item of createEstimationDto.items) {
          const prodId = Number(item.productId);
          const totalDeducted = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);

          const updatedProduct = await tx.product.update({
            where: { id: prodId },
            data: {
              currentStock: { decrement: totalDeducted },
            },
          });

          await tx.stockTransaction.create({
            data: {
              date: validDate,
              productId: prodId,
              type: TransactionType.ESTIMATION,
              quantityIn: 0,
              quantityOut: totalDeducted,
              balance: updatedProduct.currentStock,
              reference: estimation.estimationNo,
            },
          });
        }
      }

      if (sourceOrder && sourceOrder.status !== 'Converted') {
        await tx.order.update({
          where: { id: sourceOrder.id },
          data: {
            status: 'Converted',
            convertedType: 'ESTIMATION',
            convertedRef: estimation.estimationNo,
          },
        });
      }

      return estimation;
    });
  }

  findAll(query?: any) {
    const where: any = {};
    if (query?.fromDate || query?.toDate) {
      where.date = {};
      if (query.fromDate) where.date.gte = new Date(query.fromDate);
      if (query.toDate) where.date.lte = new Date(query.toDate);
    }
    if (query?.customerId) {
      where.customerId = Number(query.customerId);
    }
    if (query?.estimationNo) {
      where.estimationNo = { contains: query.estimationNo, mode: 'insensitive' };
    }

    return this.prisma.estimation.findMany({
      where,
      include: {
        customer: true,
        paymentMode: true,
        user: { select: { id: true, name: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
        items: {
          include: {
            product: {
              select: { taxPercent: true },
            },
          },
        },
      },
      orderBy: { date: 'desc' },
    });
  }

  async getNextEstimationNo() {
    return this.resolveUniqueEstimationNo(this.prisma);
  }

  findOne(id: number) {
    return this.prisma.estimation.findUnique({
      where: { id },
      include: {
        customer: true,
        paymentMode: true,
        user: { select: { id: true, name: true, vehicleNo: true, driverPhone: true, salesPersonPhone: true } },
        items: {
          include: {
            product: {
              include: {
                unit: true,
              },
            },
          },
        },
      },
    });
  }

  async remove(id: number) {
    return this.prisma.$transaction(async (tx) => {
      const estimation = await tx.estimation.findUnique({
        where: { id },
        include: { items: true },
      });

      if (!estimation) {
        throw new BadRequestException('Estimation not found');
      }

      const settings = await tx.settings.findUnique({ where: { id: 1 } });

      // Reverse stock if needed
      if (settings?.estimationStockMaintain) {
        for (const item of estimation.items) {
          const totalRestored = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
          const updatedProduct = await tx.product.update({
            where: { id: item.productId },
            data: { currentStock: { increment: totalRestored } },
          });

          await tx.stockTransaction.create({
            data: {
              date: new Date(),
              productId: item.productId,
              type: TransactionType.ESTIMATION, // Ideally could be ESTIMATION_RETURN, but keeping simple
              quantityIn: totalRestored,
              quantityOut: 0,
              balance: updatedProduct.currentStock,
              reference: `Rev-${estimation.estimationNo}`,
            },
          });
        }
      }

      await tx.estimationItem.deleteMany({
        where: { estimationId: id },
      });

      return tx.estimation.delete({
        where: { id },
      });
    });
  }
  async updateStatus(id: number, status: string) {
    return this.prisma.estimation.update({
      where: { id },
      data: { status },
    });
  }

  async update(id: number, updateEstimationDto: any) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.estimation.findUnique({ where: { id }, include: { items: true } });
      if (!existing) throw new BadRequestException('Estimation not found');

      await assertEditableBySettings(tx, existing.date, 'Estimations');

      const settings = await tx.settings.findUnique({ where: { id: 1 } });

      if (existing.stockMaintained) {
        for (const item of existing.items) {
           const totalRestored = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
           await tx.product.update({ where: { id: item.productId }, data: { currentStock: { increment: totalRestored } } });
        }
      }

      if (settings?.estimationStockMaintain) {
        await assertSufficientStock(tx, updateEstimationDto.items);
      }

      const resolvedCustomerId = await this.resolveCustomerId(tx, updateEstimationDto.customerId);
      const resolvedPaymentModeId = await this.resolvePaymentModeId(tx, updateEstimationDto.paymentModeId);

      for (const item of updateEstimationDto.items) {
        const prod = await tx.product.findUnique({ where: { id: Number(item.productId) }, select: { id: true } });
        if (!prod) {
          throw new BadRequestException(`Product not found: ${item.productId}`);
        }
      }

      await tx.estimationItem.deleteMany({ where: { estimationId: id } });

      const updated = await tx.estimation.update({
        where: { id },
        data: {
          customerId: resolvedCustomerId,
          paymentModeId: resolvedPaymentModeId,
          date: new Date(updateEstimationDto.date),
          subtotal: Number(updateEstimationDto.subtotal) || 0,
          discount: Number(updateEstimationDto.discount) || 0,
          grandTotal: Number(updateEstimationDto.grandTotal) || 0,
          stockMaintained: settings?.estimationStockMaintain || false,
          items: {
            create: updateEstimationDto.items.map((item: any) => ({
              productId: Number(item.productId),
              quantity: Number(item.quantity) || 0,
              freeQuantity: Number(item.freeQuantity) || 0,
              rate: Number(item.rate) || 0,
              discount: Number(item.discount) || 0,
              amount: Number(item.amount) || 0,
            }))
          }
        },
        include: { items: true }
      });

      if (settings?.estimationStockMaintain) {
        for (const item of updateEstimationDto.items) {
           const totalDeducted = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
           await tx.product.update({ where: { id: item.productId }, data: { currentStock: { decrement: totalDeducted } } });
        }
      }

      return updated;
    });
  }
}
