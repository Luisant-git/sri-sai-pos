import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getApiUrl } from '../api';

const logoCache = new Map<string, string | null>();

function resolveLogoUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `${getApiUrl()}${trimmed}`;
  }
  return `${getApiUrl()}/${trimmed}`;
}

function loadImageWithTimeout(src: string, timeoutMs = 1200): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    try {
      const img = new Image();
      if (!src.startsWith('data:image/') && !src.startsWith('file://')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        try {
          const natW = img.naturalWidth || img.width;
          const natH = img.naturalHeight || img.height;
          if (!natW || !natH) {
            finish(null);
            return;
          }
          // Downscale logo to lightweight thumbnail so PDF stays small & instant
          const maxW = 220;
          const scale = natW > maxW ? maxW / natW : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(natW * scale));
          canvas.height = Math.max(1, Math.round(natH * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish(null);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          finish(canvas.toDataURL('image/png'));
        } catch {
          finish(null);
        }
      };
      img.onerror = () => finish(null);
      img.src = src;
    } catch {
      finish(null);
    }
  });
}

async function loadLogoDataUrl(shopInfo?: any): Promise<string | null> {
  const rawCustomLogo = typeof shopInfo?.logoImage === 'string' ? shopInfo.logoImage.trim() : '';
  if (!rawCustomLogo) {
    return null;
  }

  if (logoCache.has(rawCustomLogo)) {
    return logoCache.get(rawCustomLogo) ?? null;
  }

  const resolved = await loadImageWithTimeout(resolveLogoUrl(rawCustomLogo), 1200);
  logoCache.set(rawCustomLogo, resolved);
  return resolved;
}

async function dispatchPdf(
  doc: jsPDF,
  fileName: string,
  mode: 'save' | 'share' = 'save',
  shareText = '',
) {
  // Yield a frame so UI spinners paint cleanly before encoding
  await new Promise((r) => window.setTimeout(r, 16));

  const bridge = (window as any).AndroidBridge;
  if (mode === 'share' && bridge && typeof bridge.sharePdf === 'function') {
    const dataUri = doc.output('datauristring');
    bridge.sharePdf(dataUri, fileName, shareText);
    return;
  }
  if (bridge && typeof bridge.savePdf === 'function') {
    const dataUri = doc.output('datauristring');
    bridge.savePdf(dataUri, fileName);
    return;
  }
  if (mode === 'share' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const blob = doc.output('blob');
      const file = new File([blob], fileName, { type: 'application/pdf' });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: fileName,
          text: shareText || undefined,
        });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }
  doc.save(fileName);
}

function formatOrderShareText(order: any, shopInfo?: any): string {
  const shop = shopInfo?.shopName || 'Sri Sai Sweets & Snacks';
  const orderNo = order.orderNo || `Order-${order.id || ''}`;
  const cust = order.customer?.name || 'Cash Customer';
  const typeLabel = order.orderType === 'ESTIMATION' ? 'Estimation' : 'Sales';
  const total = fmtMoney(order.grandTotal);
  return `*ORDER COPY - ${shop}*\nOrder No: *${orderNo}* (${typeLabel})\nCustomer: ${cust}\nTotal: *${total}*`;
}

function formatStockReportShareText(
  report: { summary: any; items: any[] },
  filterLabel: string,
  shopInfo?: any,
): string {
  const shop = shopInfo?.shopName || 'Sri Sai Sweets & Snacks';
  const dateTag = report.summary?.date || new Date().toISOString().split('T')[0];
  const ordersCount = report.summary?.totalOrders ?? 0;
  const totalQty = report.summary?.totalOverallQty ?? report.summary?.overallQty ?? 0;
  const totalVal = fmtMoney(report.summary?.totalAmount ?? report.summary?.totalValue ?? 0);
  return `*STOCK REPORT - ${shop}*\nDate: *${dateTag}* (${filterLabel})\nOrders: ${ordersCount} | Overall Qty: *${totalQty}*\nTotal Value: *${totalVal}*`;
}

function fmtMoney(val: any): string {
  const num = Number(val) || 0;
  return `Rs. ${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function drawDocumentHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  metaLine: string,
  shopInfo?: any,
): Promise<number> {
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 36;
  const logoData = await loadLogoDataUrl(shopInfo);
  const shopName = (shopInfo?.shopName || 'SRI SAI SWEETS & SNACKS').toUpperCase();

  let textX = marginX;
  if (logoData) {
    // Logo aspect ratio is 744x560 (~1.33); renders cleanly on white header with transparent background
    doc.addImage(logoData, 'PNG', marginX, 22, 66, 50);
    textX = marginX + 76;
  }

  // Size right badge box first, then constrain company text strictly before badgeX
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  const titleW = doc.getTextWidth(title || '');
  doc.setFontSize(9.5);
  const subW = doc.getTextWidth(subtitle || '');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const metaW = doc.getTextWidth(metaLine || '');
  const rightColW = Math.min(200, Math.max(148, Math.ceil(Math.max(titleW, subW, metaW) + 28)));
  const badgeX = pageW - marginX - rightColW;
  const maxCompanyW = Math.max(140, badgeX - textX - 14);

  doc.setTextColor(27, 35, 88);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  const nameLines = doc.splitTextToSize(shopName, maxCompanyW);
  doc.text(nameLines, textX, 34);

  let infoY = 34 + nameLines.length * 13.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);

  const normalizedAddr = shopInfo?.shopAddress
    ? String(shopInfo.shopAddress).replace(/,(?!\s)/g, ', ').trim()
    : '';
  const addrParts = [
    normalizedAddr,
    typeof shopInfo?.phone === 'string' && shopInfo.phone.trim() ? `Tel: ${shopInfo.phone.trim()}` : '',
    typeof shopInfo?.email === 'string' && shopInfo.email.trim() ? `Email: ${shopInfo.email.trim()}` : '',
    typeof shopInfo?.gstin === 'string' && shopInfo.gstin.trim() ? `GSTIN: ${shopInfo.gstin.trim()}` : '',
  ].filter(Boolean);

  if (addrParts.length > 0) {
    const addrLines = doc.splitTextToSize(addrParts.join('  |  '), maxCompanyW);
    doc.text(addrLines, textX, infoY);
    infoY += addrLines.length * 10.5;
  }

  // Right-side Badge Box
  const badgeCenterX = badgeX + rightColW / 2;
  doc.setFillColor(27, 35, 88);
  doc.roundedRect(badgeX, 24, rightColW, 48, 5, 5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(title, badgeCenterX, 41, { align: 'center', maxWidth: rightColW - 14 });

  doc.setFontSize(9.5);
  doc.text(subtitle, badgeCenterX, 55, { align: 'center', maxWidth: rightColW - 14 });

  if (metaLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(203, 213, 225);
    doc.text(metaLine, badgeCenterX, 66, { align: 'center', maxWidth: rightColW - 14 });
  }

  const dividerY = Math.max(84, infoY + 8);
  doc.setDrawColor(27, 35, 88);
  doc.setLineWidth(1.5);
  doc.line(marginX, dividerY, pageW - marginX, dividerY);

  return dividerY + 14;
}

async function buildOrderCopyDoc(order: any, shopInfo?: any): Promise<{ doc: jsPDF; fileName: string }> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const contentW = pageW - 72;
  const colGap = 14;
  const boxW = (contentW - colGap) / 2;

  let y = await drawDocumentHeader(
    doc,
    'ORDER COPY',
    order.orderNo || '-',
    order.orderType === 'ESTIMATION' ? 'ESTIMATION ORDER' : 'SALES ORDER',
    shopInfo,
  );

  // Two clean info boxes: Customer Details & Order Details
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  const custNameLines = doc.splitTextToSize(order.customer?.name || 'Cash Customer', boxW - 20);
  doc.setFont('helvetica', 'normal');
  const custLines = [
    ...custNameLines,
    `Phone: ${order.customer?.phone || '-'}`,
    ...(order.customer?.address
      ? doc.splitTextToSize(`Address: ${order.customer.address}`, boxW - 20)
      : []),
  ];

  const orderDateStr = new Date(order.createdAt || order.date).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const ordRawLines = [
    `Date: ${orderDateStr}`,
    `Order Type: ${order.orderType === 'ESTIMATION' ? 'ESTIMATION' : 'SALES'}`,
    `Payment: ${order.paymentMode?.name || 'Cash'}  |  Status: ${order.status || 'Pending'}`,
    ...(order.user?.name ? [`Taken By: ${order.user.name}`] : []),
    ...(order.user?.driverPhone?.trim() ? [`Driver Phone: ${order.user.driverPhone.trim()}`] : []),
    ...(order.user?.salesPersonPhone?.trim() ? [`Sales Person Phone: ${order.user.salesPersonPhone.trim()}`] : []),
  ];
  const ordLines = ordRawLines.flatMap((line) => doc.splitTextToSize(line, boxW - 20));

  const boxH = Math.max(custLines.length, ordLines.length) * 13 + 26;

  // Left Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.75);
  doc.roundedRect(36, y, boxW, boxH, 4, 4, 'FD');

  // Right Box
  doc.roundedRect(36 + boxW + colGap, y, boxW, boxH, 4, 4, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(27, 35, 88);
  doc.text('CUSTOMER DETAILS', 46, y + 15);
  doc.text('ORDER DETAILS', 46 + boxW + colGap, y + 15);

  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  custLines.forEach((line: string, i: number) => {
    doc.setFont('helvetica', i === 0 ? 'bold' : 'normal');
    doc.text(line, 46, y + 30 + i * 13);
  });

  doc.setFont('helvetica', 'normal');
  ordLines.forEach((line: string, i: number) => {
    doc.text(line, 46 + boxW + colGap, y + 30 + i * 13);
  });

  y += boxH + 10;

  if (order.notes) {
    const noteLines = doc.splitTextToSize(`Notes: ${order.notes}`, contentW - 20);
    const noteH = noteLines.length * 12 + 12;
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(253, 230, 138);
    doc.roundedRect(36, y, contentW, noteH, 4, 4, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(146, 64, 14);
    doc.text(noteLines, 46, y + 14);
    y += noteH + 10;
  }

  const rows = (order.items || []).map((item: any, idx: number) => [
    String(idx + 1),
    item.product?.name || `Product #${item.productId}`,
    item.product?.code || '-',
    `${Number(item.quantity)} ${item.product?.unit?.shortCode || ''}`.trim(),
    Number(item.freeQuantity) > 0 ? String(Number(item.freeQuantity)) : '-',
    fmtMoney(item.rate),
    fmtMoney(item.amount),
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: 36, right: 36 },
    theme: 'grid',
    head: [['S.No', 'Product Name', 'Code', 'Qty', 'Free', 'Rate', 'Amount']],
    body: rows,
    headStyles: {
      fillColor: [27, 35, 88],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      halign: 'left',
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    styles: {
      fontSize: 8.5,
      cellPadding: 6,
      lineColor: [226, 232, 240],
      lineWidth: 0.6,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 32 },
      2: { halign: 'center', cellWidth: 44 },
      3: { halign: 'right', cellWidth: 56 },
      4: { halign: 'right', cellWidth: 38 },
      5: { halign: 'right', cellWidth: 70 },
      6: { halign: 'right', cellWidth: 76, fontStyle: 'bold' },
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || y + 120;
  const totW = 205;
  const totX = pageW - 36 - totW;
  let totY = finalY + 14;

  // Ensure totals fit on page cleanly
  if (totY + 90 > doc.internal.pageSize.getHeight() - 40) {
    doc.addPage();
    totY = 40;
  }

  const hasTax = Number(order.tax || 0) > 0;
  const boxTopH = hasTax ? 44 : 26;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(totX, totY, totW, boxTopH, 4, 4, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Subtotal:', totX + 10, totY + 17);
  doc.text(fmtMoney(order.subtotal), totX + totW - 10, totY + 17, { align: 'right' });

  if (hasTax) {
    doc.text('Tax / GST:', totX + 10, totY + 35);
    doc.text(fmtMoney(order.tax), totX + totW - 10, totY + 35, { align: 'right' });
  }

  const grandY = totY + boxTopH + 4;
  doc.setFillColor(27, 35, 88);
  doc.roundedRect(totX, grandY, totW, 28, 4, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text('Grand Total', totX + 10, grandY + 18);
  doc.text(fmtMoney(order.grandTotal), totX + totW - 10, grandY + 18, { align: 'right' });

  // Footer
  const pageH = doc.internal.pageSize.getHeight();
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.75);
  doc.line(36, pageH - 42, pageW - 36, pageH - 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'This is a computer-generated Order Copy | Sri Sai Sweets & Snacks',
    pageW / 2,
    pageH - 26,
    { align: 'center' },
  );

  const safeOrderNo = (order.orderNo || `Order-${order.id || 'Copy'}`).replace(/[^a-zA-Z0-9_-]/g, '_');
  return { doc, fileName: `Order-Copy-${safeOrderNo}.pdf` };
}

export async function downloadOrderCopyPdf(order: any, shopInfo?: any) {
  const { doc, fileName } = await buildOrderCopyDoc(order, shopInfo);
  await dispatchPdf(doc, fileName, 'save');
}

export async function shareOrderCopyPdf(order: any, shopInfo?: any) {
  const { doc, fileName } = await buildOrderCopyDoc(order, shopInfo);
  await dispatchPdf(doc, fileName, 'share', formatOrderShareText(order, shopInfo));
}

async function buildStockReportDoc(
  report: { summary: any; items: any[] },
  filterLabel: string,
  shopInfo?: any,
): Promise<{ doc: jsPDF; fileName: string }> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const contentW = pageW - 72;

  let y = await drawDocumentHeader(
    doc,
    'STOCK REPORT',
    report.summary?.date || '-',
    `Order Stock Summary (${filterLabel})`,
    shopInfo,
  );

  // Clear Title Strip for User Understanding
  doc.setFillColor(238, 242, 255);
  doc.setDrawColor(199, 210, 254);
  doc.setLineWidth(0.75);
  doc.roundedRect(36, y, contentW, 24, 4, 4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(27, 35, 88);
  doc.text(
    'ORDER STOCK REPORT — Daily Product-Wise Ordered Stock Count',
    pageW / 2,
    y + 15.5,
    { align: 'center' },
  );
  y += 32;

  // 4 Neat Summary KPI Boxes
  const kpis = [
    { label: 'TOTAL ORDERS', value: String(report.summary?.totalOrders || 0) },
    { label: 'PRODUCTS', value: String(report.summary?.totalProducts || 0) },
    { label: 'OVERALL QTY', value: String(report.summary?.totalOverallQty || 0) },
    { label: 'TOTAL VALUE', value: fmtMoney(report.summary?.totalAmount || 0) },
  ];

  const kpiGap = 10;
  const kpiW = (contentW - kpiGap * 3) / 4;
  kpis.forEach((kpi, idx) => {
    const x = 36 + idx * (kpiW + kpiGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.75);
    doc.roundedRect(x, y, kpiW, 44, 4, 4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + kpiW / 2, y + 15, { align: 'center' });

    doc.setFontSize(11);
    doc.setTextColor(27, 35, 88);
    doc.text(kpi.value, x + kpiW / 2, y + 33, { align: 'center' });
  });

  y += 56;

  const rows = (report.items || []).map((item, idx) => [
    String(idx + 1),
    item.productName,
    item.productCode || '-',
    item.unit || '-',
    String(item.orderCount || 0),
    String(item.totalQuantity || 0),
    Number(item.totalFreeQuantity) > 0 ? String(item.totalFreeQuantity) : '-',
    String(item.totalOverallQty || 0),
    String(item.currentStock ?? 0),
    fmtMoney(item.totalAmount),
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: 36, right: 36 },
    theme: 'grid',
    head: [['#', 'Product Name', 'Code', 'Unit', 'Orders', 'Qty', 'Free', 'Total Qty', 'Stock', 'Amount']],
    body: rows,
    headStyles: {
      fillColor: [27, 35, 88],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    styles: {
      fontSize: 8,
      cellPadding: 5,
      lineColor: [226, 232, 240],
      lineWidth: 0.6,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 24 },
      2: { halign: 'center', cellWidth: 34 },
      3: { halign: 'center', cellWidth: 32 },
      4: { halign: 'center', cellWidth: 38 },
      5: { halign: 'right', cellWidth: 36 },
      6: { halign: 'right', cellWidth: 32 },
      7: { halign: 'right', cellWidth: 46, fontStyle: 'bold' },
      8: { halign: 'right', cellWidth: 40 },
      9: { halign: 'right', cellWidth: 68, fontStyle: 'bold' },
    },
  });

  const pageH = doc.internal.pageSize.getHeight();
  doc.setDrawColor(226, 232, 240);
  doc.line(36, pageH - 42, pageW - 36, pageH - 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Generated from Sri Sai Sweets & Snacks Order App', pageW / 2, pageH - 26, { align: 'center' });

  const dateTag = (report.summary?.date || new Date().toISOString().split('T')[0]).replace(/[^0-9-]/g, '');
  return { doc, fileName: `Stock-Report-${dateTag}.pdf` };
}

export async function downloadStockReportPdf(
  report: { summary: any; items: any[] },
  filterLabel: string,
  shopInfo?: any,
) {
  const { doc, fileName } = await buildStockReportDoc(report, filterLabel, shopInfo);
  await dispatchPdf(doc, fileName, 'save');
}

export async function shareStockReportPdf(
  report: { summary: any; items: any[] },
  filterLabel: string,
  shopInfo?: any,
) {
  const { doc, fileName } = await buildStockReportDoc(report, filterLabel, shopInfo);
  await dispatchPdf(doc, fileName, 'share', formatStockReportShareText(report, filterLabel, shopInfo));
}
