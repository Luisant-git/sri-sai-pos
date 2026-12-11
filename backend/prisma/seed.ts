import 'dotenv/config';
import { PrismaClient, TransactionType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = (
  process.env.DATABASE_URL || 'postgresql://postgres:root@localhost:5432/sri-sai-pos-main?schema=public'
).replace(/^"|"$/g, '');

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('Seeding Sri Sai Sweets & Snacks POS & Order App data...');

  // 1. Role & User
  const role = await prisma.role.upsert({
    where: { name: 'Admin' },
    update: {},
    create: { name: 'Admin', permissions: ['ALL'] },
  });

  const hashedPassword = await bcrypt.hash('password', 10);
  const admin = await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      password: hashedPassword,
      name: 'Sri Sai Admin',
      roleId: role.id,
    },
  });

  // 2. Settings
  await prisma.settings.upsert({
    where: { id: 1 },
    update: {
      shopName: 'SRI SAI SWEETS & SNACKS',
      currencySymbol: '₹',
      enableTax: true,
      taxType: 'exclusive',
      enableCustomerWiseRate: true,
      estimationShowGst: true,
      invoicePrefix: 'INV-',
    },
    create: {
      id: 1,
      shopName: 'SRI SAI SWEETS & SNACKS',
      shopAddress: '45, Bazaar Street, Krishnagiri, Tamil Nadu - 635001',
      phone: '9876543210',
      gstin: '33AAACS1234F1Z5',
      state: '33 - Tamil Nadu',
      currencySymbol: '₹',
      currencyPosition: 'before',
      invoicePrefix: 'INV-',
      enableTax: true,
      taxType: 'exclusive',
      enableCustomerWiseRate: true,
      estimationShowGst: true,
      bankName: 'ICICI BANK',
      bankAccountNo: '407305005363',
      bankBranchIfsc: 'ICIC0004073',
    },
  });

  // 3. Payment Modes
  const paymentModes: Record<string, any> = {};
  for (const name of ['Cash', 'Credit', 'UPI', 'Bank Transfer']) {
    paymentModes[name] = await prisma.paymentMode.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  // 4. Units, Categories, Brand, Taxes
  const units: Record<string, any> = {};
  for (const u of [
    { name: 'Kilograms', shortCode: 'Kg' },
    { name: 'Grams', shortCode: 'Gm' },
    { name: 'Pieces', shortCode: 'Pcs' },
    { name: 'Boxes', shortCode: 'Box' },
  ]) {
    units[u.shortCode] = await prisma.unit.upsert({
      where: { name: u.name },
      update: {},
      create: u,
    });
  }

  const catSweets = await prisma.category.upsert({
    where: { name: 'Sweets' },
    update: {},
    create: { name: 'Sweets' },
  });
  const catSnacks = await prisma.category.upsert({
    where: { name: 'Savories & Snacks' },
    update: {},
    create: { name: 'Savories & Snacks' },
  });
  const catCombos = await prisma.category.upsert({
    where: { name: 'Combo & Gift Boxes' },
    update: {},
    create: { name: 'Combo & Gift Boxes' },
  });
  const brand = await prisma.brand.upsert({
    where: { name: 'Sri Sai Sweets' },
    update: {},
    create: { name: 'Sri Sai Sweets' },
  });

  if ((await prisma.tax.count()) === 0) {
    await prisma.tax.createMany({
      data: [
        { name: 'GST 5%', rate: 5 },
        { name: 'GST 12%', rate: 12 },
        { name: 'GST 18%', rate: 18 },
      ],
    });
  }

  for (const name of ['Electricity Bill', 'Shop Rent', 'Gas & Fuel', 'Maintenance', 'Miscellaneous']) {
    await prisma.expenseCategory.upsert({ where: { name }, update: {}, create: { name } });
  }

  // 5. Customers
  const customerSeed = [
    { name: 'Cash Customer', phone: '0000000000', address: 'Counter', state: '33 - Tamil Nadu' },
    { name: 'Sri Murugan Super Market', phone: '9876543210', address: 'Main Road, Salem', state: '33 - Tamil Nadu' },
    { name: 'Lakshmi Bakery & Stores', phone: '9842012345', address: 'Bus Stand Road, Krishnagiri', state: '33 - Tamil Nadu' },
    { name: 'Balaji Catering & Events', phone: '9443056789', address: 'Market Street, Dharmapuri', state: '33 - Tamil Nadu' },
  ];

  const customers: Record<string, any> = {};
  for (const c of customerSeed) {
    const existing = await prisma.customer.findFirst({ where: { name: c.name } });
    customers[c.name] = existing || (await prisma.customer.create({ data: c }));
  }

  // 6. Products (Sweets & Snacks, including 1 out-of-stock item with currentStock = 0)
  const productSeed = [
    { name: 'Mysore Pak (Pure Ghee)', code: 'SW01', hsnCode: '2106', unitId: units.Kg.id, categoryId: catSweets.id, brandId: brand.id, purchaseRate: 380, sellingRate: 520, wholesaleRate: 480, mrp: 560, taxPercent: 5, currentStock: 45 },
    { name: 'Kaju Katli', code: 'SW02', hsnCode: '2106', unitId: units.Kg.id, categoryId: catSweets.id, brandId: brand.id, purchaseRate: 680, sellingRate: 920, wholesaleRate: 860, mrp: 980, taxPercent: 5, currentStock: 30 },
    { name: 'Motichoor Laddu', code: 'SW03', hsnCode: '2106', unitId: units.Kg.id, categoryId: catSweets.id, brandId: brand.id, purchaseRate: 260, sellingRate: 380, wholesaleRate: 350, mrp: 420, taxPercent: 5, currentStock: 60 },
    { name: 'Butter Murukku 250g', code: 'SN01', hsnCode: '1905', unitId: units.Pcs.id, categoryId: catSnacks.id, brandId: brand.id, purchaseRate: 55, sellingRate: 85, wholesaleRate: 78, mrp: 95, taxPercent: 12, currentStock: 120 },
    { name: 'Kara Boondi 250g', code: 'SN02', hsnCode: '2106', unitId: units.Pcs.id, categoryId: catSnacks.id, brandId: brand.id, purchaseRate: 50, sellingRate: 80, wholesaleRate: 72, mrp: 90, taxPercent: 12, currentStock: 90 },
    { name: 'Madras Mixture 500g', code: 'SN03', hsnCode: '2106', unitId: units.Pcs.id, categoryId: catSnacks.id, brandId: brand.id, purchaseRate: 110, sellingRate: 165, wholesaleRate: 150, mrp: 185, taxPercent: 12, currentStock: 75 },
    { name: 'Festive Assorted Sweet Box 1Kg', code: 'CB01', hsnCode: '2106', unitId: units.Box.id, categoryId: catCombos.id, brandId: brand.id, purchaseRate: 450, sellingRate: 640, wholesaleRate: 590, mrp: 700, taxPercent: 5, currentStock: 25 },
    { name: 'Badam Halwa', code: 'SW04', hsnCode: '2106', unitId: units.Kg.id, categoryId: catSweets.id, brandId: brand.id, purchaseRate: 620, sellingRate: 840, wholesaleRate: 790, mrp: 900, taxPercent: 5, currentStock: 0 },
  ];

  const products: Record<string, any> = {};
  for (const p of productSeed) {
    products[p.code] = await prisma.product.upsert({
      where: { code: p.code },
      update: {},
      create: p,
    });
  }

  // Customer-wise fixed rate example
  await prisma.customerProductRate.upsert({
    where: {
      customerId_productId: {
        customerId: customers['Sri Murugan Super Market'].id,
        productId: products['SW01'].id,
      },
    },
    update: {},
    create: {
      customerId: customers['Sri Murugan Super Market'].id,
      productId: products['SW01'].id,
      rate: 480,
    },
  });

  // 7. Sample Sales Invoices (for Sales Invoices tab)
  if ((await prisma.sale.count()) === 0) {
    const s1 = await prisma.sale.create({
      data: {
        invoiceNo: 'INV-00001',
        date: new Date(),
        customerId: customers['Cash Customer'].id,
        userId: admin.id,
        paymentModeId: paymentModes.Cash.id,
        subtotal: 170,
        tax: 20.4,
        discount: 0,
        grandTotal: 190.4,
        items: {
          create: [
            { productId: products['SN01'].id, quantity: 2, freeQuantity: 0, rate: 85, tax: 20.4, amount: 190.4 },
          ],
        },
      },
    });
    await prisma.stockTransaction.create({
      data: { productId: products['SN01'].id, type: TransactionType.SALE, quantityOut: 2, balance: 120, reference: s1.invoiceNo },
    });

    const s2 = await prisma.sale.create({
      data: {
        invoiceNo: 'INV-00002',
        date: new Date(),
        customerId: customers['Sri Murugan Super Market'].id,
        userId: admin.id,
        paymentModeId: paymentModes.Credit.id,
        subtotal: 1280,
        tax: 64,
        discount: 0,
        grandTotal: 1344,
        items: {
          create: [
            { productId: products['CB01'].id, quantity: 2, freeQuantity: 0, rate: 640, tax: 64, amount: 1344 },
          ],
        },
      },
    });
    await prisma.stockTransaction.create({
      data: { productId: products['CB01'].id, type: TransactionType.SALE, quantityOut: 2, balance: 25, reference: s2.invoiceNo },
    });
  }

  // 8. Sample Estimation (for Estimation List tab)
  if ((await prisma.estimation.count()) === 0) {
    await prisma.estimation.create({
      data: {
        estimationNo: 'EST-00001',
        date: new Date(),
        customerId: customers['Lakshmi Bakery & Stores'].id,
        userId: admin.id,
        paymentModeId: paymentModes.Cash.id,
        subtotal: 1650,
        discount: 0,
        grandTotal: 1650,
        status: 'Pending',
        items: {
          create: [
            { productId: products['SN03'].id, quantity: 10, freeQuantity: 0, rate: 165, discount: 0, amount: 1650 },
          ],
        },
      },
    });
  }

  // 9. Sample Pending Mobile Orders (for SalesList > Orders, EstimationList > Orders, and Order App)
  if ((await prisma.order.count()) === 0) {
    await prisma.order.create({
      data: {
        orderNo: 'ORD-00001',
        date: new Date(),
        customerId: customers['Sri Murugan Super Market'].id,
        userId: admin.id,
        paymentModeId: paymentModes.Credit.id,
        orderType: 'SALE',
        status: 'Pending',
        subtotal: 2400,
        discount: 0,
        tax: 120,
        grandTotal: 2520,
        notes: 'Fresh morning Mysore Pak batch',
        items: {
          create: [
            { productId: products['SW01'].id, quantity: 5, freeQuantity: 0, rate: 480, tax: 120, amount: 2520 },
          ],
        },
      },
    });

    await prisma.order.create({
      data: {
        orderNo: 'ORD-00002',
        date: new Date(),
        customerId: customers['Balaji Catering & Events'].id,
        userId: admin.id,
        paymentModeId: paymentModes.Cash.id,
        orderType: 'SALE',
        status: 'Pending',
        subtotal: 1900,
        discount: 0,
        tax: 95,
        grandTotal: 1995,
        notes: 'Wedding counter pickup',
        items: {
          create: [
            { productId: products['SW03'].id, quantity: 5, freeQuantity: 0, rate: 380, tax: 95, amount: 1995 },
          ],
        },
      },
    });

    await prisma.order.create({
      data: {
        orderNo: 'ORD-00003',
        date: new Date(),
        customerId: customers['Lakshmi Bakery & Stores'].id,
        userId: admin.id,
        paymentModeId: paymentModes.Cash.id,
        orderType: 'ESTIMATION',
        status: 'Pending',
        subtotal: 1280,
        discount: 0,
        tax: 64,
        grandTotal: 1344,
        notes: 'Send festive gift box estimation',
        items: {
          create: [
            { productId: products['CB01'].id, quantity: 2, freeQuantity: 0, rate: 640, tax: 64, amount: 1344 },
          ],
        },
      },
    });
  }

  console.log('Seed complete! Login -> username: admin | password: password');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
