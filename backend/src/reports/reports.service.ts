import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private buildUtcDateWhere(fromDateStr?: string, toDateStr?: string) {
    const whereDate: any = {};
    if (fromDateStr || toDateStr) {
      whereDate.date = {};
      if (fromDateStr) {
        whereDate.date.gte = new Date(`${fromDateStr}T00:00:00.000Z`);
      }
      if (toDateStr) {
        whereDate.date.lte = new Date(`${toDateStr}T23:59:59.999Z`);
      }
    }
    return whereDate;
  }

  private buildExpenseDateWhere(fromDateStr?: string, toDateStr?: string) {
    const whereDate: any = {};
    if (fromDateStr || toDateStr) {
      whereDate.date = {};
      if (fromDateStr) {
        whereDate.date.gte = new Date(`${fromDateStr}T00:00:00+08:00`);
      }
      if (toDateStr) {
        whereDate.date.lte = new Date(`${toDateStr}T23:59:59.999+08:00`);
      }
    }
    return whereDate;
  }

  async getProfitLoss(fromDateStr?: string, toDateStr?: string) {
    const whereDateUtc = this.buildUtcDateWhere(fromDateStr, toDateStr);
    const whereDateExpense = this.buildExpenseDateWhere(fromDateStr, toDateStr);

    // 1. Product / POS Sales (excluding GST/tax)
    const salesAgg = await this.prisma.sale.aggregate({
      where: whereDateUtc,
      _sum: { grandTotal: true, tax: true },
    });
    const productSales =
      Number(salesAgg._sum.grandTotal || 0) - Number(salesAgg._sum.tax || 0);

    // Standalone Service Sales (excluding GST/tax)
    const serviceSalesAgg = await this.prisma.serviceSale.aggregate({
      where: whereDateUtc,
      _sum: { grandTotal: true, tax: true },
    });
    const serviceSales =
      Number(serviceSalesAgg._sum.grandTotal || 0) -
      Number(serviceSalesAgg._sum.tax || 0);

    const grossSales = productSales + serviceSales;

    // 2. Sales Returns
    const salesReturnsAgg = await this.prisma.salesReturn.aggregate({
      where: whereDateUtc,
      _sum: { totalAmount: true },
    });
    const totalSalesReturns = Number(salesReturnsAgg._sum.totalAmount || 0);

    const netOperatingRevenue = grossSales - totalSalesReturns;

    // 3. True Cost of Goods Sold (COGS) from sold items & returned items
    const [saleItems, salesReturnItems] = await Promise.all([
      this.prisma.saleItem.findMany({
        where: {
          sale: whereDateUtc,
          isService: false,
          productId: { not: null },
        },
        select: {
          productId: true,
          quantity: true,
          freeQuantity: true,
        },
      }),
      this.prisma.salesReturnItem.findMany({
        where: {
          salesReturn: whereDateUtc,
        },
        select: {
          productId: true,
          returnQty: true,
        },
      }),
    ]);

    const productIds = Array.from(
      new Set([
        ...saleItems.map((i) => i.productId).filter((id): id is number => id !== null),
        ...salesReturnItems.map((i) => i.productId),
      ]),
    );

    const unitCostByProduct = new Map<number, number>();
    if (productIds.length > 0) {
      const products = await this.prisma.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          purchaseRate: true,
          isManufacturingProduct: true,
        },
      });

      const zeroRateMfgIds = products
        .filter((p) => p.isManufacturingProduct && Number(p.purchaseRate || 0) <= 0)
        .map((p) => p.id);

      const productionUnitCost = new Map<number, number>();
      if (zeroRateMfgIds.length > 0) {
        const prods = await this.prisma.production.findMany({
          where: { finishedProductId: { in: zeroRateMfgIds } },
          include: { rawMaterial: true },
        });
        const agg = new Map<number, { cost: number; qty: number }>();
        for (const pr of prods) {
          const prev = agg.get(pr.finishedProductId) || { cost: 0, qty: 0 };
          prev.cost +=
            Number(pr.intakeQuantity || 0) * Number(pr.rawMaterial?.purchaseRate || 0);
          prev.qty += Number(pr.outcomeQuantity || 0);
          agg.set(pr.finishedProductId, prev);
        }
        for (const [pid, val] of agg.entries()) {
          if (val.qty > 0) {
            productionUnitCost.set(pid, val.cost / val.qty);
          }
        }
      }

      for (const p of products) {
        let unitCost = Number(p.purchaseRate || 0);
        if (unitCost <= 0 && p.isManufacturingProduct) {
          unitCost = productionUnitCost.get(p.id) || 0;
        }
        unitCostByProduct.set(p.id, unitCost);
      }
    }

    let soldItemsCost = 0;
    for (const item of saleItems) {
      if (!item.productId) continue;
      const unitCost = unitCostByProduct.get(item.productId) || 0;
      const qtyOut = Number(item.quantity || 0) + Number(item.freeQuantity || 0);
      soldItemsCost += qtyOut * unitCost;
    }

    let returnedItemsCost = 0;
    for (const ret of salesReturnItems) {
      const unitCost = unitCostByProduct.get(ret.productId) || 0;
      returnedItemsCost += Number(ret.returnQty || 0) * unitCost;
    }

    const netCogs = soldItemsCost - returnedItemsCost;
    const grossProfit = netOperatingRevenue - netCogs;

    // 4. Purchases Summary (Informational reference, excl. tax)
    const [purchasesAgg, rawMatPurchasesAgg, purchaseReturnsAgg] = await Promise.all([
      this.prisma.purchase.aggregate({
        where: whereDateUtc,
        _sum: { grandTotal: true, tax: true },
      }),
      this.prisma.rawMaterialPurchase.aggregate({
        where: whereDateUtc,
        _sum: { grandTotal: true, tax: true },
      }),
      this.prisma.purchaseReturn.aggregate({
        where: whereDateUtc,
        _sum: { totalAmount: true },
      }),
    ]);

    const grossPurchases =
      (Number(purchasesAgg._sum.grandTotal || 0) - Number(purchasesAgg._sum.tax || 0)) +
      (Number(rawMatPurchasesAgg._sum.grandTotal || 0) -
        Number(rawMatPurchasesAgg._sum.tax || 0));
    const totalPurchaseReturns = Number(purchaseReturnsAgg._sum.totalAmount || 0);
    const netPurchases = grossPurchases - totalPurchaseReturns;

    // 5. Operating Expenses (Itemized by Category)
    const expenses = await this.prisma.expense.findMany({
      where: whereDateExpense,
      include: { category: true },
    });

    const expensesByCategory: Record<string, number> = {};
    let totalExpenses = 0;

    for (const exp of expenses) {
      const amount = Number(exp.amount || 0);
      totalExpenses += amount;
      const catName = exp.category?.name || 'Uncategorized';
      if (!expensesByCategory[catName]) {
        expensesByCategory[catName] = 0;
      }
      expensesByCategory[catName] += amount;
    }

    const itemizedExpenses = Object.keys(expensesByCategory).map((name) => ({
      name,
      amount: expensesByCategory[name],
    }));

    const netProfit = grossProfit - totalExpenses;

    return {
      productSales,
      serviceSales,
      grossSales,
      totalSalesReturns,
      netOperatingRevenue,
      soldItemsCost,
      returnedItemsCost,
      netCogs,
      grossProfit,
      grossPurchases,
      totalPurchaseReturns,
      netPurchases,
      itemizedExpenses,
      totalExpenses,
      netProfit,
    };
  }

  async getBatchProfitAndLoss(workName?: string, productId?: number) {
    const whereClause: any = {};
    if (workName) {
      whereClause.workName = workName;
    }
    if (productId) {
      whereClause.finishedProductId = Number(productId);
    }

    const productions = await this.prisma.production.findMany({
      where: whereClause,
      include: {
        rawMaterial: {
          include: { rawMaterialPurchaseItems: true }
        },
        finishedProduct: true,
      },
    });

    let totalCost = 0;
    let totalRevenue = 0;

    const materialsUsed: Record<string, { quantity: number; cost: number; name: string }> = {};

    let totalProducedQty = 0;
    let totalTheoreticalYield = 0;

    productions.forEach(prod => {
      const intakeQty = Number(prod.intakeQuantity || 0);
      const purchaseRate = Number(prod.rawMaterial?.purchaseRate || 0);
      const cost = intakeQty * purchaseRate;
      
      const outcomeQty = Number(prod.outcomeQuantity || 0);
      const sellingRate = Number(prod.finishedProduct?.sellingRate || 0);
      const revenue = outcomeQty * sellingRate;

      totalCost += cost;
      totalRevenue += revenue;
      totalProducedQty += outcomeQty;

      // theoretical yield calculation
      const rmSqM = Number(prod.rawMaterial?.rawMaterialPurchaseItems?.[0]?.sqM || 0);
      const productSqM = Number(prod.finishedProduct?.sqM || 0);
      const rawSqMUsed = intakeQty * rmSqM;
      if (productSqM > 0) {
        totalTheoreticalYield += (rawSqMUsed / productSqM);
      }

      const matName = prod.rawMaterial?.name || 'Unknown';
      if (!materialsUsed[matName]) {
        materialsUsed[matName] = { quantity: 0, cost: 0, name: matName };
      }
      materialsUsed[matName].quantity += intakeQty;
      materialsUsed[matName].cost += cost;
    });

    const profit = totalRevenue - totalCost;
    
    const wastageQty = totalTheoreticalYield > 0 ? Math.max(0, totalTheoreticalYield - totalProducedQty) : 0;
    const wastagePercentage = totalTheoreticalYield > 0 ? (wastageQty / totalTheoreticalYield) * 100 : 0;
    
    const wastageCost = totalCost * (wastagePercentage / 100);
    const costPerUnit = totalProducedQty > 0 ? (totalCost / totalProducedQty) : 0;

    return {
      workName,
      totalCost,
      totalRevenue,
      profit,
      totalProducedQty,
      wastageQty,
      wastagePercentage,
      wastageCost,
      costPerUnit,
      materialsUsed: Object.values(materialsUsed),
    };
  }

  async getSupplierOutstanding(supplierId: number) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
    });
    if (!supplier) return 0;

    const creditMode = await this.prisma.paymentMode.findFirst({
      where: { name: { equals: 'Credit', mode: 'insensitive' } }
    });
    const creditModeId = creditMode?.id || -1;

    const purchases = await this.prisma.purchase.aggregate({
      where: { 
        supplierId,
        paymentModeId: creditModeId
      },
      _sum: { grandTotal: true },
    });

    const payments = await this.prisma.supplierPayment.aggregate({
      where: { supplierId },
      _sum: { amount: true },
    });

    const purchaseReturns = await this.prisma.purchaseReturn.aggregate({
      where: { supplierId },
      _sum: { totalAmount: true },
    });

    const openingBalance = Number(supplier.openingBalance) || 0;
    const isOpeningCredit = supplier.openingBalanceType === 'Cr'; // Cr means we owe them
    const isOpeningDebit = supplier.openingBalanceType === 'Dr';
    
    let totalOwed = 0;
    if (isOpeningCredit) totalOwed += openingBalance;
    if (isOpeningDebit) totalOwed -= openingBalance;

    const totalPurchases = Number(purchases._sum.grandTotal) || 0;
    const totalPaid = Number(payments._sum.amount) || 0;
    const totalReturns = Number(purchaseReturns._sum.totalAmount) || 0;

    return totalOwed + totalPurchases - totalPaid - totalReturns;
  }

  async getProductWiseSales(fromDate?: string, toDate?: string, productId?: number, supplierId?: number) {
    const whereDate: any = {};
    if (fromDate || toDate) {
      whereDate.date = {};
      if (fromDate) {
        whereDate.date.gte = new Date(`${fromDate}T00:00:00+08:00`);
      }
      if (toDate) {
        whereDate.date.lte = new Date(`${toDate}T23:59:59.999+08:00`);
      }
    }

    const saleItems = await this.prisma.saleItem.findMany({
      where: {
        sale: whereDate,
        ...(productId ? { productId } : {}),
        ...(supplierId ? { product: { supplierId } } : {}),
      },
      include: {
        sale: {
          include: {
            customer: true,
            paymentMode: true,
          }
        },
        product: {
          include: {
            supplier: true,
            category: true,
            unit: true,
          }
        }
      },
      orderBy: {
        sale: { date: 'desc' }
      }
    });

    const productGroups: any = {};

    for (const item of saleItems) {
      if (!item.product) continue;
      
      const productKey = `${item.product.code ? item.product.code + ' - ' : ''}${item.product.name}`;
      
      if (!productGroups[productKey]) {
        productGroups[productKey] = {
          productId: item.productId,
          productName: productKey,
          rawProductName: item.product.name,
          productCode: item.product.code || '',
          barcode: item.product.barcode || '',
          categoryName: item.product.category?.name || 'General',
          unitName: item.product.unit?.name || '',
          supplierId: item.product.supplierId || null,
          supplierName: item.product.supplier?.name || 'Unassigned Supplier',
          items: [],
          totalQty: 0,
          totalValue: 0,
          totalCost: 0,
          totalProfit: 0,
        };
      }

      const qty = Number(item.quantity) || 0;
      const value = Number(item.amount) || 0;
      const purchaseRate = Number(item.product.purchaseRate) || 0;
      const cost = qty * purchaseRate;
      const profit = value - cost;

      productGroups[productKey].items.push({
        saleId: item.saleId,
        invoiceNo: item.sale?.invoiceNo || '-',
        date: item.sale?.date || new Date(),
        customerName: item.sale?.customer?.name || 'Cash Customer',
        customerPhone: item.sale?.customer?.phone || '',
        paymentMode: item.sale?.paymentMode?.name || '-',
        qty: qty,
        rate: Number(item.rate) || (qty > 0 ? value / qty : 0),
        value: value,
        cost: cost,
        profit: profit,
      });

      productGroups[productKey].totalQty += qty;
      productGroups[productKey].totalValue += value;
      productGroups[productKey].totalCost += cost;
      productGroups[productKey].totalProfit += profit;
    }

    return Object.values(productGroups).sort((a: any, b: any) => a.productName.localeCompare(b.productName));
  }

  async getSupplierWiseSales(fromDate?: string, toDate?: string, supplierId?: number) {
    const whereDate: any = {};
    if (fromDate || toDate) {
      whereDate.date = {};
      if (fromDate) {
        whereDate.date.gte = new Date(`${fromDate}T00:00:00+08:00`);
      }
      if (toDate) {
        whereDate.date.lte = new Date(`${toDate}T23:59:59.999+08:00`);
      }
    }

    const saleItems = await this.prisma.saleItem.findMany({
      where: {
        sale: whereDate,
        ...(supplierId ? { product: { supplierId } } : {}),
      },
      include: {
        sale: {
          include: {
            customer: true,
            paymentMode: true,
          }
        },
        product: {
          include: {
            supplier: true,
            unit: true,
          }
        }
      },
      orderBy: {
        sale: { date: 'desc' }
      }
    });

    const supplierGroups: Record<string, any> = {};

    for (const item of saleItems) {
      const supplier = item.product?.supplier;
      const supplierKey = supplier ? `supplier-${supplier.id}` : 'supplier-unassigned';
      const supplierName = supplier?.name || 'Unassigned / Direct Purchase';

      if (!supplierGroups[supplierKey]) {
        supplierGroups[supplierKey] = {
          supplierId: supplier?.id || null,
          supplierName: supplierName,
          supplierCode: supplier?.id ? `SUP-${supplier.id}` : '-',
          phone: supplier?.phone || '-',
          contactPerson: supplier?.contactPerson || '',
          outstandingBalance: 0,
          productsMap: {},
          totalQty: 0,
          totalSalesValue: 0,
          totalCostValue: 0,
          totalMargin: 0,
          itemsCount: 0,
        };
      }

      const qty = Number(item.quantity) || 0;
      const value = Number(item.amount) || 0;
      const purchaseRate = Number(item.product?.purchaseRate || 0);
      const cost = qty * purchaseRate;
      const profit = value - cost;

      const pId: number = item.productId || 0;
      if (!supplierGroups[supplierKey].productsMap[pId]) {
        supplierGroups[supplierKey].productsMap[pId] = {
          productId: pId,
          productName: item.product?.name || 'Unknown',
          productCode: item.product?.code || '',
          unitName: item.product?.unit?.name || '',
          purchaseRate: purchaseRate,
          sellingRate: Number(item.product?.sellingRate || 0),
          qty: 0,
          salesValue: 0,
          costValue: 0,
          margin: 0,
          invoices: [],
        };
      }

      const prod = supplierGroups[supplierKey].productsMap[pId];
      prod.qty += qty;
      prod.salesValue += value;
      prod.costValue += cost;
      prod.margin += profit;
      prod.invoices.push({
        invoiceNo: item.sale?.invoiceNo || '-',
        date: item.sale?.date || new Date(),
        customerName: item.sale?.customer?.name || 'Cash Customer',
        qty,
        rate: Number(item.rate) || (qty > 0 ? value / qty : 0),
        value,
      });

      supplierGroups[supplierKey].totalQty += qty;
      supplierGroups[supplierKey].totalSalesValue += value;
      supplierGroups[supplierKey].totalCostValue += cost;
      supplierGroups[supplierKey].totalMargin += profit;
      supplierGroups[supplierKey].itemsCount += 1;
    }

    // Calculate live outstanding balance for each supplier in the report
    const groupsArray: any[] = Object.values(supplierGroups);
    for (const group of groupsArray) {
      if (group.supplierId) {
        group.outstandingBalance = await this.getSupplierOutstanding(group.supplierId);
      } else {
        group.outstandingBalance = 0;
      }
      group.products = Object.values(group.productsMap).sort((a: any, b: any) => b.salesValue - a.salesValue);
      delete group.productsMap;
    }

    return groupsArray.sort((a: any, b: any) => a.supplierName.localeCompare(b.supplierName));
  }
}
