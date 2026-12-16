import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  private parseOptionalEditDays(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.floor(parsed);
  }

  private parseOptionalEditDate(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value !== 'string') {
      throw new BadRequestException('Invalid invoice edit from date.');
    }
    const trimmed = value.trim();
    if (!trimmed) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) {
      throw new BadRequestException('Invoice edit from date must be in YYYY-MM-DD format.');
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      throw new BadRequestException('Invalid calendar date for invoice edit window.');
    }
    return trimmed;
  }

  async getSettings() {
    let settings = await this.prisma.settings.findUnique({
      where: { id: 1 },
    });

    if (!settings) {
      settings = await this.prisma.settings.create({
        data: {
          id: 1,
          shopName: 'My Shop',
          currencySymbol: 'RM',
          currencyPosition: 'before',
          invoicePrefix: 'INV-',
        },
      });
    }

    return settings;
  }

  async updateSettings(data: any) {
    const hasFromDate = Object.prototype.hasOwnProperty.call(data, 'invoiceEditFromDate');
    const hasToDate = Object.prototype.hasOwnProperty.call(data, 'invoiceEditToDate');
    const parsedFromDate = hasFromDate ? this.parseOptionalEditDate(data.invoiceEditFromDate) : undefined;
    const parsedToDate = hasToDate ? this.parseOptionalEditDate(data.invoiceEditToDate) : undefined;

    if (hasFromDate || hasToDate) {
      const existing =
        hasFromDate && hasToDate
          ? null
          : await this.prisma.settings.findUnique({
              where: { id: 1 },
              select: { invoiceEditFromDate: true, invoiceEditToDate: true },
            });
      const effectiveFrom = hasFromDate ? parsedFromDate : existing?.invoiceEditFromDate ?? null;
      const effectiveTo = hasToDate ? parsedToDate : existing?.invoiceEditToDate ?? null;
      if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
        throw new BadRequestException('Invoice edit From Date cannot be after To Date.');
      }
    }

    return this.prisma.settings.upsert({
      where: { id: 1 },
      update: {
        shopName: data.shopName,
        shopAddress: data.shopAddress,
        city: data.city,
        state: data.state,
        country: data.country,
        upiId: data.upiId,
        phone: data.phone,
        email: data.email,
        gstin: data.gstin,
        currencySymbol: data.currencySymbol,
        currencyPosition: data.currencyPosition,
        invoicePrefix: data.invoicePrefix,
        invoiceTitle: data.invoiceTitle,
        invoiceHeader: data.invoiceHeader,
        invoiceNotes: data.invoiceNotes,
        signatureImage: data.signatureImage,
        logoImage: data.logoImage,
        enableTax: data.enableTax === true || data.enableTax === 'true',
        taxType: data.taxType,
        enableCustomerWiseRate: data.enableCustomerWiseRate === true || data.enableCustomerWiseRate === 'true',
        estimationStockMaintain: data.estimationStockMaintain === true || data.estimationStockMaintain === 'true',
        estimationShowGst: data.estimationShowGst === true || data.estimationShowGst === 'true',
        printFormat: data.printFormat || 'A4',
        estimationPrintFormat: data.estimationPrintFormat || 'A4',
        estimationUpiId: data.estimationUpiId,
        enableService: data.enableService === true || data.enableService === 'true',
        enableUnifiedPOS: data.enableUnifiedPOS === true || data.enableUnifiedPOS === 'true',
        serviceInvoicePrefix: data.serviceInvoicePrefix || 'SRV-',
        servicePrintFormat: data.servicePrintFormat || 'thermal',
        enableInvoiceEdit: data.enableInvoiceEdit === true || data.enableInvoiceEdit === 'true',
        ...(Object.prototype.hasOwnProperty.call(data, 'invoiceEditDays')
          ? { invoiceEditDays: this.parseOptionalEditDays(data.invoiceEditDays) }
          : {}),
        ...(hasFromDate ? { invoiceEditFromDate: parsedFromDate } : {}),
        ...(hasToDate ? { invoiceEditToDate: parsedToDate } : {}),
        panNo: data.panNo,
        bankName: data.bankName,
        bankAccountNo: data.bankAccountNo,
        bankBranchIfsc: data.bankBranchIfsc,
        jurisdiction: data.jurisdiction,
        enableProductImage: data.enableProductImage === true || data.enableProductImage === 'true',
        enableMfgProductImage: data.enableMfgProductImage === true || data.enableMfgProductImage === 'true',
      },
      create: {
        id: 1,
        shopName: data.shopName || 'My Shop',
        shopAddress: data.shopAddress,
        city: data.city,
        state: data.state,
        country: data.country,
        upiId: data.upiId,
        phone: data.phone,
        email: data.email,
        gstin: data.gstin,
        currencySymbol: data.currencySymbol || 'RM',
        currencyPosition: data.currencyPosition || 'before',
        invoicePrefix: data.invoicePrefix || 'INV-',
        invoiceTitle: data.invoiceTitle || 'INVOICE',
        invoiceHeader: data.invoiceHeader,
        invoiceNotes: data.invoiceNotes,
        signatureImage: data.signatureImage,
        logoImage: data.logoImage,
        enableTax: data.enableTax === true || data.enableTax === 'true',
        taxType: data.taxType || 'exclusive',
        enableCustomerWiseRate: data.enableCustomerWiseRate === true || data.enableCustomerWiseRate === 'true',
        estimationStockMaintain: data.estimationStockMaintain === true || data.estimationStockMaintain === 'true',
        estimationShowGst: data.estimationShowGst === true || data.estimationShowGst === 'true',
        printFormat: data.printFormat || 'A4',
        estimationPrintFormat: data.estimationPrintFormat || 'A4',
        estimationUpiId: data.estimationUpiId,
        enableService: data.enableService === true || data.enableService === 'true',
        enableUnifiedPOS: data.enableUnifiedPOS === true || data.enableUnifiedPOS === 'true',
        serviceInvoicePrefix: data.serviceInvoicePrefix || 'SRV-',
        servicePrintFormat: data.servicePrintFormat || 'thermal',
        enableInvoiceEdit: data.enableInvoiceEdit === true || data.enableInvoiceEdit === 'true',
        invoiceEditDays: this.parseOptionalEditDays(data.invoiceEditDays),
        invoiceEditFromDate: parsedFromDate ?? null,
        invoiceEditToDate: parsedToDate ?? null,
        panNo: data.panNo,
        bankName: data.bankName,
        bankAccountNo: data.bankAccountNo,
        bankBranchIfsc: data.bankBranchIfsc,
        jurisdiction: data.jurisdiction,
        enableProductImage: data.enableProductImage === true || data.enableProductImage === 'true',
        enableMfgProductImage: data.enableMfgProductImage === true || data.enableMfgProductImage === 'true',
      },
    });
  }

  async resetDatabase(type: string) {
    try {
      const truncateTransactions = async () => {
        const tables = [
          'ServiceSaleItem', 'ServiceSale',
          'SaleItem', 'Sale', 'SalesReturnItem', 'SalesReturn',
          'PurchaseItem', 'Purchase', 'PurchaseReturnItem', 'PurchaseReturn',
          'StockTransaction', 'Expense', 'SupplierPayment', 'CustomerReceipt',
          'RawMaterialPurchaseItem', 'RawMaterialPurchase', 'Production',
          'EstimationItem', 'Estimation'
        ];
        for (const table of tables) {
          await this.prisma.$executeRawUnsafe(`TRUNCATE TABLE "${table}" CASCADE;`);
        }
        await this.prisma.product.updateMany({ data: { currentStock: 0 } });
      };

      const truncateMaster = async () => {
        const tables = [
          'Product', 'Supplier', 'Customer', 'Category', 'Brand', 'Unit', 'ExpenseCategory',
          'Tax', 'RawMaterial', 'ProductRawMaterial', 'CustomerProductRate'
        ];
        for (const table of tables) {
          await this.prisma.$executeRawUnsafe(`TRUNCATE TABLE "${table}" CASCADE;`);
        }
      };

      if (type === 'transactions') {
        await truncateTransactions();
      } else if (type === 'master') {
        await truncateMaster();
      } else if (type === 'full') {
        await truncateTransactions();
        await truncateMaster();
      } else {
        throw new BadRequestException('Invalid reset type');
      }

      return { message: 'Database reset successfully' };
    } catch (error: any) {
      console.error('Reset DB Error:', error);
      throw new BadRequestException('Failed to reset database: ' + (error?.message || ''));
    }
  }
}
