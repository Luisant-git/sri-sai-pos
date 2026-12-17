import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Loader2, QrCode, Download, Share2, X } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { dataUrlToBlob, sanitizeFileNamePart, shareOrDownloadFile } from '../utils/shareFile';
import { cleanSettingText, hasRichTextContent } from '../utils/settingsDisplay';

const numberToWords = (num: number, isIndian: boolean = true): string => {
  const value = Math.abs(Number(num) || 0);
  if (value === 0) return isIndian ? 'RUPEES ZERO ONLY' : 'ZERO ONLY';

  const a = ['', 'ONE ', 'TWO ', 'THREE ', 'FOUR ', 'FIVE ', 'SIX ', 'SEVEN ', 'EIGHT ', 'NINE ', 'TEN ', 'ELEVEN ', 'TWELVE ', 'THIRTEEN ', 'FOURTEEN ', 'FIFTEEN ', 'SIXTEEN ', 'SEVENTEEN ', 'EIGHTEEN ', 'NINETEEN '];
  const b = ['', '', 'TWENTY ', 'THIRTY ', 'FORTY ', 'FIFTY ', 'SIXTY ', 'SEVENTY ', 'EIGHTY ', 'NINETY '];

  const convertTwoDigits = (n: number): string => {
    if (n < 20) return a[n];
    return b[Math.floor(n / 10)] + (n % 10 ? a[n % 10] : '');
  };

  const convertThreeDigits = (n: number): string => {
    if (n < 100) return convertTwoDigits(n);
    return a[Math.floor(n / 100)] + 'HUNDRED ' + (n % 100 ? convertTwoDigits(n % 100) : '');
  };

  const convertIndian = (n: number): string => {
    if (n === 0) return '';
    let out = '';
    const crore = Math.floor(n / 10000000);
    n %= 10000000;
    const lakh = Math.floor(n / 100000);
    n %= 100000;
    const thousand = Math.floor(n / 1000);
    n %= 1000;
    if (crore > 0) out += convertIndian(crore) + 'CRORE ';
    if (lakh > 0) out += convertTwoDigits(lakh) + 'LAKH ';
    if (thousand > 0) out += convertTwoDigits(thousand) + 'THOUSAND ';
    if (n > 0) out += convertThreeDigits(n);
    return out.trim();
  };

  const convertWestern = (n: number): string => {
    if (n === 0) return '';
    let out = '';
    const million = Math.floor(n / 1000000);
    n %= 1000000;
    const thousand = Math.floor(n / 1000);
    n %= 1000;
    if (million > 0) out += convertThreeDigits(million) + 'MILLION ';
    if (thousand > 0) out += convertThreeDigits(thousand) + 'THOUSAND ';
    if (n > 0) out += convertThreeDigits(n);
    return out.trim();
  };

  let whole = Math.floor(value);
  let fractional = Math.round((value - whole) * 100);
  if (fractional >= 100) {
    whole += 1;
    fractional = 0;
  }

  const wholeWords = whole > 0
    ? (isIndian ? convertIndian(whole) : convertWestern(whole))
    : 'ZERO';
  const fracWords = fractional > 0
    ? (isIndian ? convertTwoDigits(fractional).trim() : convertTwoDigits(fractional).trim())
    : '';

  if (isIndian) {
    return fracWords
      ? `RUPEES ${wholeWords} AND ${fracWords} PAISA ONLY`
      : `RUPEES ${wholeWords} ONLY`;
  }
  return fracWords
    ? `${wholeWords} AND CENTS ${fracWords} ONLY`
    : `${wholeWords} ONLY`;
};

const parseStateAndCode = (stateStr?: string | null, gstin?: string | null) => {
  const raw = (stateStr || '').trim();
  const gst = (gstin || '').trim();
  const gstPrefix = /^\d{2}/.test(gst) ? gst.slice(0, 2) : '';

  const match = raw.match(/^(\d{1,2})\s*[-–:]\s*(.+)$/);
  if (match) {
    return { code: match[1].padStart(2, '0'), name: match[2].trim() };
  }
  if (/^\d{1,2}$/.test(raw)) {
    return { code: raw.padStart(2, '0'), name: '' };
  }
  return { code: gstPrefix, name: raw };
};

const formatDisplayDate = (dateInput?: string | Date | null): string => {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};
import { useSettings } from '../contexts/SettingsContext';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { QRCodeCanvas } from 'qrcode.react';
import toast from 'react-hot-toast';

interface InvoicePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  sale: any;
  hiddenRenderer?: boolean;
  isEstimation?: boolean;
  autoPrint?: boolean;
  forceFormat?: 'a4' | 'a5' | 'thermal';
}

const InvoicePrintModal = ({ isOpen, onClose, sale: initialSale, hiddenRenderer = false, isEstimation = false, autoPrint = false, forceFormat }: InvoicePrintModalProps) => {
  const { settings } = useSettings();
  const [isSharing, setIsSharing] = useState(false);
  const [isSharingQR, setIsSharingQR] = useState(false);
  const [isDownloadingQR, setIsDownloadingQR] = useState(false);
  const preloadedLogoRef = useRef<{ src: string; dataUrl: string; width: number; height: number } | null>(null);
  const failedLogoSrcRef = useRef<string | null>(null);
  const preloadedPayIconsRef = useRef<HTMLImageElement[] | null>(null);
  const formatStorageKey = isEstimation ? 'estimationPrintFormat' : 'invoicePrintFormat';
  const [printFormat, setPrintFormat] = useState<'a4' | 'a5' | 'thermal'>(
    () => {
      const saved = (localStorage.getItem(formatStorageKey) || 'a4').toLowerCase();
      return (saved === 'a5' || saved === 'thermal') ? saved as 'a5' | 'thermal' : 'a4';
    }
  );

  // Sync from settings when loaded (forceFormat takes priority, then settings.estimationPrintFormat / settings.printFormat)
  useEffect(() => {
    if (forceFormat) {
      setPrintFormat(forceFormat);
      return;
    }
    const configuredFormat = isEstimation
      ? (settings?.estimationPrintFormat || settings?.printFormat)
      : settings?.printFormat;
    if (configuredFormat) {
      const fmt = configuredFormat.toLowerCase() as 'a4' | 'a5' | 'thermal';
      if (fmt === 'a4' || fmt === 'a5' || fmt === 'thermal') {
        setPrintFormat(fmt);
        localStorage.setItem(formatStorageKey, fmt);
      }
    }
  }, [forceFormat, isEstimation, formatStorageKey, settings?.printFormat, settings?.estimationPrintFormat]);

  // Always fetch full sale data to ensure unit, paymentMode, customer are fully populated
  const { data: fullSale, isLoading } = useQuery({
    queryKey: [isEstimation ? 'estimation-print' : 'invoice-print', initialSale?.id],
    queryFn: async () => (await api.get(`/${isEstimation ? 'estimations' : 'sales'}/${initialSale.id}`)).data,
    enabled: isOpen && !!initialSale?.id,
    staleTime: 0,
    gcTime: 0,
  });

  const sale = fullSale || initialSale;
  const invoiceNo = sale?.estimationNo || sale?.invoiceNo || '';
  const showPaymentInfo = !isEstimation || (sale?.stockMaintained ?? settings?.estimationStockMaintain);
  const activeUpiId = isEstimation
    ? cleanSettingText(settings?.estimationUpiId)
    : cleanSettingText(settings?.upiId);
  const shopName = cleanSettingText(settings?.shopName) || 'POS Suite 360';
  const invoiceTitle = cleanSettingText(settings?.invoiceTitle);
  const shopAddress = cleanSettingText(settings?.shopAddress);
  const shopCityLine = [settings?.city, settings?.state, settings?.country].map(cleanSettingText).filter(Boolean).join(', ');
  const shopPhone = cleanSettingText(settings?.phone);
  const shopEmail = cleanSettingText(settings?.email);
  const shopGstin = cleanSettingText(settings?.gstin);
  const logoImage = cleanSettingText(settings?.logoImage);
  const signatureImage = cleanSettingText(settings?.signatureImage);
  const jurisdiction = cleanSettingText(settings?.jurisdiction);
  const hasTerms = hasRichTextContent(settings?.invoiceNotes);
  const driverPhone = cleanSettingText(sale?.user?.driverPhone);
  const salesPersonPhone = cleanSettingText(sale?.user?.salesPersonPhone);

  useEffect(() => {
    if (autoPrint && !isLoading && sale) {
      const timer = setTimeout(() => {
        window.print();
        onClose();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [autoPrint, isLoading, sale, onClose]);

  useEffect(() => {
    if (!isOpen || !settings?.logoImage) {
      if (!settings?.logoImage) {
        preloadedLogoRef.current = null;
        failedLogoSrcRef.current = null;
      }
      return;
    }
    const logoSrc = settings.logoImage;
    if (preloadedLogoRef.current?.src === logoSrc || failedLogoSrcRef.current === logoSrc) return;

    let cancelled = false;
    const img = new Image();
    if (!logoSrc.startsWith('data:')) {
      img.crossOrigin = 'Anonymous';
    }
    img.onload = () => {
      if (cancelled) return;
      try {
        const srcW = img.width || 100;
        const srcH = img.height || 40;
        const maxLogoPxW = 400;
        const maxLogoPxH = 160;
        const scale = Math.min(1, maxLogoPxW / srcW, maxLogoPxH / srcH);
        const targetW = Math.max(1, Math.round(srcW * scale));
        const targetH = Math.max(1, Math.round(srcH * scale));
        const cv = document.createElement('canvas');
        cv.width = targetW;
        cv.height = targetH;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetW, targetH);
        }
        preloadedLogoRef.current = {
          src: logoSrc,
          dataUrl: cv.toDataURL('image/png'),
          width: targetW,
          height: targetH,
        };
        failedLogoSrcRef.current = null;
      } catch {
        preloadedLogoRef.current = null;
        failedLogoSrcRef.current = logoSrc;
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        preloadedLogoRef.current = null;
        failedLogoSrcRef.current = logoSrc;
      }
    };
    img.src = logoSrc;
    return () => {
      cancelled = true;
    };
  }, [isOpen, settings?.logoImage]);

  useEffect(() => {
    if (!isOpen || preloadedPayIconsRef.current) return;
    let cancelled = false;
    const srcs = ['/icons/gpay.png', '/icons/phonepe.png', '/icons/paytm.png', '/icons/upi.png'];
    Promise.all(
      srcs.map(
        (src) =>
          new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'Anonymous';
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = src;
          })
      )
    )
      .then((imgs) => {
        if (!cancelled) preloadedPayIconsRef.current = imgs;
      })
      .catch(() => { /* fallback handled at share time */ });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && invoiceNo) {
      const originalTitle = document.title;
      document.title = `invoice_${invoiceNo}`;
      return () => {
        document.title = originalTitle;
      };
    }
  }, [isOpen, invoiceNo]);

  if (!isOpen) return null;

  if (isLoading && !hiddenRenderer) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
        <div className="bg-white p-6 rounded-md shadow-lg font-bold text-blue-900 flex items-center gap-3">
          <Loader2 className="animate-spin" size={20} /> Loading invoice data...
        </div>
      </div>
    );
  }

  const date = formatDisplayDate(sale?.date);
  const customerName = sale?.customer?.name || 'CASH A/C';
  const items = sale?.items || [];
  const rawGrandTotal = Number(sale?.grandTotal || 0);
  const currency = settings?.currencySymbol || 'RM';
  const isIndianCurrency =
    currency.includes('₹') ||
    currency.toUpperCase().includes('RS') ||
    currency.toUpperCase().includes('INR') ||
    (settings?.country || '').trim().toLowerCase() === 'india';

  const storeStateInfo = parseStateAndCode(settings?.state, settings?.gstin);
  const custStateInfo = parseStateAndCode(sale?.customer?.state, sale?.customer?.gstNumber);
  const isIntraState = Boolean(
    (storeStateInfo.code && custStateInfo.code && storeStateInfo.code === custStateInfo.code) ||
    (storeStateInfo.name && custStateInfo.name && storeStateInfo.name.toLowerCase() === custStateInfo.name.toLowerCase())
  );

  const sellerPan =
    (settings?.panNo || '').trim().toUpperCase() ||
    (settings?.gstin && settings.gstin.trim().length >= 12 ? settings.gstin.trim().slice(2, 12).toUpperCase() : '');

  const rawSubtotalVal = Number(sale?.subtotal || 0);
  const discountVal = Number(sale?.discount || 0);
  const totalTaxVal = Number(sale?.tax || 0);
  const freightVal = Number(sale?.freightCharges || 0);

  const showTaxColumns = !isEstimation && (Boolean(settings?.enableTax) || totalTaxVal > 0 || items.some((it: any) => Number(it.tax || 0) > 0 || Number(it.product?.taxPercent || 0) > 0));
  const isEstimationWithGst = isEstimation && Boolean(settings?.estimationShowGst);
  const showMrpColumn = !isEstimation && items.some((it: any) => !it.isService);

  const totalQty = items.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0);
  const totalFreeQty = items.reduce((sum: number, it: any) => sum + (Number(it.freeQuantity) || 0), 0);
  const itemsAmountSum = items.reduce((sum: number, it: any) => sum + Number(it.amount || it.total || 0), 0);
  const amountIsPreTax = Math.abs(rawSubtotalVal - itemsAmountSum) < 0.05 && totalTaxVal > 0;

  const getItemTaxDetails = (it: any) => {
    const qty = Number(it.quantity) || 0;
    const rawRate = Number(it.rate) || 0;
    const itemAmt = Number(it.amount || it.total || 0);
    const itemDisc = Number(it.discount || 0);
    const rawTax = Number(it.tax || 0);
    let gstRate = Number(!it.isService ? it.product?.taxPercent : it.serviceItem?.taxPercent) || 0;
    if (isEstimationWithGst) {
      let lineTotalWithGst: number;
      let rateWithGst: number;
      if (itemDisc === 0) {
        rateWithGst = Math.round(rawRate * (1 + gstRate / 100));
        lineTotalWithGst = Number((qty * rateWithGst).toFixed(2));
      } else {
        lineTotalWithGst = Math.round(itemAmt * (1 + gstRate / 100));
        rateWithGst = qty > 0
          ? Number((lineTotalWithGst / qty).toFixed(2))
          : Math.round(rawRate * (1 + gstRate / 100));
      }
      return {
        itemAmt,
        itemTax: 0,
        itemTaxable: lineTotalWithGst,
        gstRate,
        exclRate: rateWithGst,
        lineTotal: lineTotalWithGst,
      };
    }
    const preInferredTaxable = amountIsPreTax ? itemAmt : Math.max(0, itemAmt - rawTax);
    if (gstRate === 0 && rawTax > 0 && preInferredTaxable > 0) {
      gstRate = Math.round((rawTax / preInferredTaxable) * 10000) / 100;
    }
    const itemTax = rawTax > 0
      ? rawTax
      : (showTaxColumns && gstRate > 0
          ? (amountIsPreTax ? (itemAmt * gstRate) / 100 : itemAmt - itemAmt / (1 + gstRate / 100))
          : 0);
    const itemTaxable = amountIsPreTax ? itemAmt : Math.max(0, itemAmt - itemTax);
    const exclRate = showTaxColumns
      ? (qty > 0
          ? itemTaxable / qty
          : (gstRate > 0 ? rawRate / (1 + gstRate / 100) : rawRate))
      : rawRate;
    const lineTotal = amountIsPreTax ? itemAmt + itemTax : itemAmt;
    return { itemAmt, itemTax, itemTaxable, gstRate, exclRate, lineTotal };
  };
  const totalItemsTax = items.reduce((sum: number, it: any) => sum + getItemTaxDetails(it).itemTax, 0);
  const totalItemsLineAmount = items.reduce((sum: number, it: any) => sum + getItemTaxDetails(it).lineTotal, 0);

  const subtotalVal = isEstimationWithGst ? totalItemsLineAmount : rawSubtotalVal;
  const taxableTotalVal = Math.max(0, subtotalVal - discountVal);
  const grandTotal = isEstimationWithGst
    ? Math.max(0, Math.round(subtotalVal - discountVal))
    : rawGrandTotal;

  const cgstTotal = isIntraState ? totalTaxVal / 2 : 0;
  const sgstTotal = isIntraState ? totalTaxVal / 2 : 0;
  const igstTotal = isIntraState ? 0 : totalTaxVal;

  // Build GST Rate-wise breakdown for the Tax Summary table
  const taxBreakdownMap = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  if (showTaxColumns) {
    items.forEach((it: any) => {
      const { itemTax, itemTaxable, gstRate } = getItemTaxDetails(it);
      const existing = taxBreakdownMap.get(gstRate) || { rate: gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      existing.taxable += itemTaxable;
      if (isIntraState) {
        existing.cgst += itemTax / 2;
        existing.sgst += itemTax / 2;
      } else {
        existing.igst += itemTax;
      }
      taxBreakdownMap.set(gstRate, existing);
    });
  }
  const taxBreakdownRows = Array.from(taxBreakdownMap.values()).sort((a, b) => a.rate - b.rate);
  const bankName = cleanSettingText(settings?.bankName);
  const bankAccountNo = cleanSettingText(settings?.bankAccountNo);
  const bankBranchIfsc = cleanSettingText(settings?.bankBranchIfsc);
  const hasBankDetails = !isEstimation && Boolean(bankName || bankAccountNo || bankBranchIfsc);

  const handleWhatsApp = async () => {
    setIsSharing(true);
    try {
      const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
      const W = 210;
      const margin = 14;
      let y = margin;
      const col = margin;
      const lineH = 6;

      const addText = (t: string | string[], x: number, yPos: number, opts: any = {}) => {
        doc.setFontSize(opts.size || 10);
        doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
        doc.setTextColor(opts.color || '#1e293b');
        const textOpts: any = {};
        if (opts.maxWidth) textOpts.maxWidth = opts.maxWidth;
        if (opts.align) textOpts.align = opts.align;
        doc.text(t || '', x, yPos, textOpts);
      };

      // Logo (use preloaded data URL synchronously so Windows Share keeps its user gesture)
      if (logoImage) {
        const maxW = 50, maxH = 20;
        const cached = preloadedLogoRef.current?.src === logoImage ? preloadedLogoRef.current : null;
        if (cached) {
          try {
            const ratio = Math.min(maxW / (cached.width || 100), maxH / (cached.height || 40));
            const lw = (cached.width || 100) * ratio;
            const lh = (cached.height || 40) * ratio;
            doc.addImage(cached.dataUrl, 'PNG', col, y, lw, lh, undefined, 'FAST');
            y += lh + 4;
          } catch { /* skip */ }
        }
      }

      addText(shopName.toUpperCase(), col, y, { size: 14, bold: true, color: '#04325E' }); y += 7;
      if (invoiceTitle) { addText(invoiceTitle, col, y, { size: 10, color: '#1A63A8' }); y += 5; }
      if (shopAddress) { addText(shopAddress, col, y, { size: 9, color: '#475569' }); y += 5; }
      if (shopCityLine) { addText(shopCityLine, col, y, { size: 9, bold: true, color: '#475569' }); y += 5; }
      if (shopPhone) { addText(`Tel: ${shopPhone}`, col, y, { size: 9, color: '#475569' }); y += 5; }
      if (shopEmail) { addText(`Email: ${shopEmail}`, col, y, { size: 9, color: '#475569' }); y += 5; }
      if (!isEstimation && shopGstin) { addText(`GSTIN: ${shopGstin}`, col, y, { size: 9, color: '#475569' }); y += 5; }

      // Invoice label top-right
      addText(isEstimation ? 'BILL' : 'TAX INVOICE', W - margin, margin + 4, { size: 16, bold: true, color: '#1A63A8', align: 'right' });
      doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor('#334155');
      doc.text(`${isEstimation ? 'Est No' : 'Invoice No'}: #${invoiceNo}`, W - margin, margin + 11, { align: 'right' });

      y += 4;
      doc.setDrawColor('#e2e8f0'); doc.setLineWidth(0.3); doc.line(col, y, W - margin, y); y += 6;

      // Bill To (left column)
      const billStartY = y;
      addText('BUYER / BILLED TO', col, y, { size: 8, bold: true, color: '#64748b' }); y += 5;
      addText(customerName, col, y, { size: 11, bold: true }); y += 5;
      if (sale?.customer?.address) {
        const addressLines = doc.splitTextToSize(sale.customer.address, 84);
        addText(addressLines, col, y, { size: 9, color: '#475569' }); y += (addressLines.length * 4) + 1;
      }
      if (custStateInfo.name || custStateInfo.code) {
        const stateText = [
          custStateInfo.name,
          custStateInfo.code ? `State Code: ${custStateInfo.code}` : ''
        ].filter(Boolean).join('   ');
        addText(stateText, col, y, { size: 9, color: '#475569' }); y += 5;
      }
      if (sale?.customer?.phone) { addText(`Phone: ${sale.customer.phone}`, col, y, { size: 9, color: '#475569' }); y += 5; }
      if (!isEstimation && sale?.customer?.gstNumber) { addText(`GSTIN: ${sale.customer.gstNumber}`, col, y, { size: 9, bold: true, color: '#334155' }); y += 5; }
      const buyerBottomY = y;

      // Invoice/Estimation details — right column, aligned with Bill To
      const midX = W / 2 + 4;
      const lx = midX, vx = W - margin;
      let iy = billStartY;
      addText(isEstimation ? 'ESTIMATION DETAILS' : 'INVOICE DETAILS', midX, iy, { size: 8, bold: true, color: '#64748b' }); iy += 5;
      doc.setFontSize(9); doc.setTextColor('#334155');
      const detailRows: [string, string][] = [
        [isEstimation ? 'Est No:' : 'Invoice No:', `#${invoiceNo}`],
        ['Invoice Date:', date],
        ...(!isEstimation && sellerPan ? [['PAN No:', sellerPan] as [string, string]] : []),
        ...(driverPhone ? [['Driver Phone:', driverPhone] as [string, string]] : []),
        ...(salesPersonPhone ? [['Sales Person Phone:', salesPersonPhone] as [string, string]] : []),
        ['Payment:', sale?.paymentMode?.name || 'Cash'],
      ];
      if (Number(sale?.customer?.openingBalance) > 0) {
        detailRows.push(['Pending:', `${currency.replace('\u20b9', 'Rs.')} ${Number(sale.customer.openingBalance).toFixed(2)}`]);
      }
      detailRows.forEach(([label, val]) => {
        doc.setFont('helvetica', 'bold'); doc.text(label, lx, iy);
        doc.setFont('helvetica', 'normal'); doc.text(val, vx, iy, { align: 'right' }); iy += 5;
      });

      y = Math.max(buyerBottomY, iy) + 3;
      doc.setDrawColor('#e2e8f0'); doc.line(col, y, W - margin, y); y += 5;

      // Table header
      const pdfCurr = currency.replace('\u20b9', 'Rs.');
      const drawItemsTableHeader = () => {
        doc.setFillColor('#2D6AA1'); doc.rect(col, y - 4, W - margin * 2, 8, 'F');
        doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor('#ffffff');
        doc.text('S.No', col + 2, y + 1);
        doc.text('DESCRIPTION OF GOODS', col + 10, y + 1);
        doc.text('HSN', col + 66, y + 1, { align: 'center' });
        doc.text('QTY', col + 84, y + 1, { align: 'center' });
        doc.text('RATE', col + 106, y + 1, { align: 'right' });
        if (showTaxColumns) {
          doc.text('GST RATE', col + 120, y + 1, { align: 'center' });
          doc.text('GST AMT', col + 145, y + 1, { align: 'right' });
        }
        if (showMrpColumn) doc.text('MRP', col + 163, y + 1, { align: 'right' });
        doc.text(`AMT (${pdfCurr})`, W - margin - 2, y + 1, { align: 'right' });
        y += 7;
      };
      drawItemsTableHeader();

      // Table rows
      items.forEach((item: any, idx: number) => {
        if (y > 265) {
          doc.addPage();
          y = margin + 4;
          drawItemsTableHeader();
        }
        const displayName = item.isService
          ? (item.itemName || item.serviceItem?.name || '')
          : `${item.product?.name || ''}${item.product?.code ? ` (${item.product.code})` : ''}`;
        const splitName = doc.splitTextToSize(displayName, 46);
        const rowH = Math.max(lineH + 1, splitName.length * 4 + 2);
        if (idx % 2 === 0) { doc.setFillColor('#f8fafc'); doc.rect(col, y - 4, W - margin * 2, rowH, 'F'); }

        const { itemTax, gstRate, exclRate, lineTotal } = getItemTaxDetails(item);
        const formattedGstRate = `${Math.round(gstRate * 100) / 100}%`;
        const mrpVal = Number(!item.isService ? item.product?.mrp : 0) || 0;

        const freeQty = Number(item.freeQuantity || 0);
        const unitLabel = item.isService ? 'Svc' : (item.product?.unit?.shortCode || 'Nos');
        doc.setFontSize(8); doc.setTextColor('#1e293b');
        doc.setFont('helvetica', 'normal'); doc.text(String(idx + 1), col + 4, y, { align: 'center' });
        doc.setFont('helvetica', 'bold'); doc.text(splitName, col + 10, y);
        doc.setFont('helvetica', 'normal');
        doc.text(!item.isService && item.product?.hsnCode ? String(item.product.hsnCode) : '-', col + 66, y, { align: 'center' });
        doc.text(`${Number(item.quantity || 0)}${freeQty > 0 ? `+${freeQty}F` : ''} ${unitLabel}`, col + 84, y, { align: 'center' });
        doc.text(exclRate.toFixed(2), col + 106, y, { align: 'right' });
        if (showTaxColumns) {
          doc.text(formattedGstRate, col + 120, y, { align: 'center' });
          doc.text(itemTax.toFixed(2), col + 145, y, { align: 'right' });
        }
        if (showMrpColumn) doc.text(mrpVal > 0 ? mrpVal.toFixed(2) : '-', col + 163, y, { align: 'right' });
        doc.setFont('helvetica', 'bold');
        doc.text(lineTotal.toFixed(2), W - margin - 2, y, { align: 'right' });
        y += rowH;
      });

      // Table Total Row (Total Qty + Total GST + Total Amount)
      doc.setFillColor('#F0F5FA'); doc.rect(col, y - 3.5, W - margin * 2, 7, 'F');
      doc.setDrawColor('#1A63A8'); doc.setLineWidth(0.3);
      doc.line(col, y - 3.5, W - margin, y - 3.5);
      doc.line(col, y + 3.5, W - margin, y + 3.5);
      doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor('#000000');
      doc.text('Total', col + 10, y + 1);
      doc.text(`${Number(totalQty).toFixed(2)}${totalFreeQty > 0 ? ` (+${totalFreeQty}F)` : ''}`, col + 84, y + 1, { align: 'center' });
      if (showTaxColumns) doc.text(totalItemsTax.toFixed(2), col + 145, y + 1, { align: 'right' });
      doc.text(`${pdfCurr} ${totalItemsLineAmount.toFixed(2)}`, W - margin - 2, y + 1, { align: 'right' });
      y += 9;

      if (y > 215) {
        doc.addPage();
        y = margin + 4;
      }

      // Totals Summary (right side) & Bank / Terms (left side)
      const totalsX = W - margin - 64;
      const valX = W - margin - 2;
      let ty = y;

      doc.setFontSize(8.5); doc.setFont('helvetica', 'normal'); doc.setTextColor('#334155');
      doc.text(showTaxColumns ? 'Taxable Amount:' : 'Amount:', totalsX, ty); doc.text(subtotalVal.toFixed(2), valX, ty, { align: 'right' }); ty += 5;
      if (discountVal > 0) {
        doc.text('Discount:', totalsX, ty); doc.text(`-${discountVal.toFixed(2)}`, valX, ty, { align: 'right' }); ty += 5;
        doc.setFont('helvetica', 'bold');
        doc.text(showTaxColumns ? 'Taxable Total:' : 'Total:', totalsX, ty); doc.text(taxableTotalVal.toFixed(2), valX, ty, { align: 'right' }); ty += 5;
        doc.setFont('helvetica', 'normal');
      }
      if (showTaxColumns && totalTaxVal > 0) {
        doc.text('Sales CGST:', totalsX, ty); doc.text(cgstTotal.toFixed(2), valX, ty, { align: 'right' }); ty += 5;
        doc.text('Sales SGST:', totalsX, ty); doc.text(sgstTotal.toFixed(2), valX, ty, { align: 'right' }); ty += 5;
        doc.text('Sales IGST:', totalsX, ty); doc.text(igstTotal.toFixed(2), valX, ty, { align: 'right' }); ty += 5;
      }
      if (freightVal > 0) {
        doc.text('Freight Charges (+):', totalsX, ty); doc.text(freightVal.toFixed(2), valX, ty, { align: 'right' }); ty += 5;
      }
      /* Round Off hidden on invoice */

      // Total due highlight box
      doc.setFillColor('#F0F5FA'); doc.rect(totalsX - 3, ty - 3.5, W - margin - totalsX + 3, 9.5, 'F');
      doc.setDrawColor('#1A63A8'); doc.setLineWidth(0.45);
      doc.line(totalsX - 3, ty - 3.5, W - margin, ty - 3.5);
      doc.line(totalsX - 3, ty + 6, W - margin, ty + 6);
      doc.setFontSize(10.5); doc.setFont('helvetica', 'bold'); doc.setTextColor('#04325E');
      doc.text('Total Due:', totalsX, ty + 2.5);
      doc.text(`${pdfCurr} ${grandTotal.toFixed(2)}`, valX, ty + 2.5, { align: 'right' });
      ty += 11;

      // Bank Details & Terms on left column beside totals
      let ly = y;
      if (hasBankDetails) {
        doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor('#1A63A8');
        doc.text("COMPANY'S BANK DETAILS", col, ly); ly += 4.5;
        doc.setFontSize(7.5); doc.setTextColor('#1e293b');
        if (bankName) {
          doc.setFont('helvetica', 'bold'); doc.text('Bank Name: ', col, ly);
          doc.setFont('helvetica', 'normal'); doc.text(bankName, col + 26, ly); ly += 4;
        }
        if (bankAccountNo) {
          doc.setFont('helvetica', 'bold'); doc.text('Account No: ', col, ly);
          doc.setFont('helvetica', 'normal'); doc.text(bankAccountNo, col + 26, ly); ly += 4;
        }
        if (bankBranchIfsc) {
          doc.setFont('helvetica', 'bold'); doc.text('Branch & IFSC: ', col, ly);
          doc.setFont('helvetica', 'normal'); doc.text(bankBranchIfsc, col + 26, ly); ly += 4;
        }
        ly += 3;
      }

      if (hasTerms) {
        const rawNotes = settings?.invoiceNotes || '';
        doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor('#1A63A8');
        doc.text('TERMS & CONDITIONS', col, ly); ly += 4.5;
        const cleanNotes = rawNotes
          .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n')
          .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
          .replace(/(\d+\.)/g, '\n$1').replace(/\n\s*\n/g, '\n').trim();
        const splitNotes = doc.splitTextToSize(cleanNotes, totalsX - col - 8);
        doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor('#334155');
        doc.text(splitNotes, col, ly);
        ly += splitNotes.length * 3.5 + 3;
      }

      y = Math.max(ty, ly) + 2;

      // Amount Chargeable in words + E. & O.E
      doc.setFillColor('#F8FAFC'); doc.rect(col, y - 3.5, W - margin * 2, 10, 'F');
      doc.setDrawColor('#E2E8F0'); doc.setLineWidth(0.3); doc.rect(col, y - 3.5, W - margin * 2, 10);
      doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor('#64748B');
      doc.text('Amount Chargeable (in words):', col + 2, y);
      doc.text('E. & O.E', W - margin - 2, y, { align: 'right' });
      doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor('#04325E');
      doc.text(numberToWords(grandTotal, isIndianCurrency), col + 2, y + 4.5, { maxWidth: W - margin * 2 - 4 });
      y += 12;

      // GST Breakdown Table
      if (showTaxColumns && taxBreakdownRows.length > 0) {
        if (y > 240) { doc.addPage(); y = margin + 4; }
        doc.setFillColor('#2D6AA1'); doc.rect(col, y - 3.5, W - margin * 2, 7, 'F');
        doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor('#ffffff');
        doc.text('GST RATE', col + 2, y + 1);
        doc.text('TAXABLE VALUE', col + 50, y + 1, { align: 'right' });
        doc.text('CGST %', col + 68, y + 1, { align: 'center' });
        doc.text('CGST AMT', col + 94, y + 1, { align: 'right' });
        doc.text('SGST %', col + 112, y + 1, { align: 'center' });
        doc.text('SGST AMT', col + 138, y + 1, { align: 'right' });
        doc.text('IGST %', col + 155, y + 1, { align: 'center' });
        doc.text('IGST AMT', W - margin - 2, y + 1, { align: 'right' });
        y += 6.5;

        taxBreakdownRows.forEach((row, rIdx) => {
          if (rIdx % 2 === 0) { doc.setFillColor('#f8fafc'); doc.rect(col, y - 3.5, W - margin * 2, 5.5, 'F'); }
          doc.setFontSize(7.5); doc.setFont('helvetica', 'normal'); doc.setTextColor('#1e293b');
          doc.text(`GST ${row.rate}%`, col + 2, y);
          doc.text(row.taxable.toFixed(2), col + 50, y, { align: 'right' });
          doc.text(isIntraState ? `${row.rate / 2}%` : '0%', col + 68, y, { align: 'center' });
          doc.text(row.cgst.toFixed(2), col + 94, y, { align: 'right' });
          doc.text(isIntraState ? `${row.rate / 2}%` : '0%', col + 112, y, { align: 'center' });
          doc.text(row.sgst.toFixed(2), col + 138, y, { align: 'right' });
          doc.text(!isIntraState ? `${row.rate}%` : '0%', col + 155, y, { align: 'center' });
          doc.text(row.igst.toFixed(2), W - margin - 2, y, { align: 'right' });
          y += 5.5;
        });

        doc.setFillColor('#F0F5FA'); doc.rect(col, y - 3.5, W - margin * 2, 6, 'F');
        doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor('#04325E');
        doc.text('Total', col + 2, y);
        doc.text(taxBreakdownRows.reduce((s, r) => s + r.taxable, 0).toFixed(2), col + 50, y, { align: 'right' });
        doc.text(taxBreakdownRows.reduce((s, r) => s + r.cgst, 0).toFixed(2), col + 94, y, { align: 'right' });
        doc.text(taxBreakdownRows.reduce((s, r) => s + r.sgst, 0).toFixed(2), col + 138, y, { align: 'right' });
        doc.text(taxBreakdownRows.reduce((s, r) => s + r.igst, 0).toFixed(2), W - margin - 2, y, { align: 'right' });
        y += 6.5;

        doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor('#1A63A8');
        doc.text(`Tax Amount (in words): ${numberToWords(totalTaxVal, isIndianCurrency)}`, col + 2, y, { maxWidth: W - margin * 2 - 4 });
        y += 7;
      }

      // QR code (left) & Authorised Signatory (right)
      const qrCanvas = document.getElementById('upi-qr-code-canvas') as HTMLCanvasElement | null;
      const isA5Pdf = printFormat === 'a5';
      const fitsHalfA4 = isA5Pdf && y <= 116;
      const bottomBlockY = isA5Pdf ? (fitsHalfA4 ? Math.max(y + 2, 114) : y + 3) : Math.max(y + 2, 240);
      if (isA5Pdf && bottomBlockY > 258) {
        doc.addPage();
        y = margin + 4;
      }
      const effectiveBottomY = isA5Pdf && bottomBlockY > 258 ? y : bottomBlockY;
      if (activeUpiId && grandTotal > 0 && qrCanvas) {
        try {
          const styledCanvas = document.createElement('canvas');
          const ctx2 = styledCanvas.getContext('2d');
          if (ctx2) {
            const sc = 2;
            const sw = 200 * sc; const sh = 200 * sc;
            styledCanvas.width = sw; styledCanvas.height = sh;
            ctx2.imageSmoothingEnabled = true; ctx2.imageSmoothingQuality = 'high';
            ctx2.fillStyle = '#F8FAFC'; ctx2.fillRect(0, 0, sw, sh);
            ctx2.fillStyle = '#04325E'; ctx2.fillRect(0, 0, sw, 44 * sc);
            ctx2.textAlign = 'center';
            ctx2.fillStyle = '#ffffff'; ctx2.font = `bold ${8 * sc}px sans-serif`;
            ctx2.fillText((settings?.shopName || 'POS Suite 360').toUpperCase(), sw / 2, 18 * sc);
            ctx2.fillStyle = '#94A3B8'; ctx2.font = `bold ${6 * sc}px sans-serif`;
            ctx2.fillText('SCAN TO PAY', sw / 2, 32 * sc);
            ctx2.fillStyle = '#ffffff';
            ctx2.fillRect(8 * sc, 48 * sc, sw - 16 * sc, 140 * sc);
            const qrSz = 80 * sc;
            ctx2.drawImage(qrCanvas, (sw - qrSz) / 2, 52 * sc, qrSz, qrSz);
            ctx2.fillStyle = '#64748B'; ctx2.font = `bold ${5 * sc}px sans-serif`;
            ctx2.fillText(`INVOICE: #${invoiceNo}`, sw / 2, 142 * sc);
            ctx2.fillStyle = '#0F172A'; ctx2.font = `bold ${8 * sc}px sans-serif`;
            ctx2.fillText(`${pdfCurr} ${Number(grandTotal).toFixed(2)}`, sw / 2, 158 * sc);
            ctx2.fillStyle = '#64748B'; ctx2.font = `${4.5 * sc}px sans-serif`;
            ctx2.fillText(activeUpiId.trim(), sw / 2, 172 * sc);
            const dataUrl = styledCanvas.toDataURL('image/png');
            const qrY = isA5Pdf ? effectiveBottomY : Math.min(bottomBlockY, 244);
            const qrW = isA5Pdf ? 24 : 34; const qrH = isA5Pdf ? 24 : 34;
            doc.addImage(dataUrl, 'PNG', col, qrY, qrW, qrH, undefined, 'FAST');
            const dlUrl = window.location.origin + '/upi-redirect?pa=' + encodeURIComponent(activeUpiId.trim()) + '&pn=' + encodeURIComponent((settings && settings.shopName) || 'Shop') + '&tr=' + encodeURIComponent(invoiceNo) + '&am=' + Number(grandTotal).toFixed(2) + '&cu=INR';
            doc.link(col, qrY, qrW, qrH, { url: dlUrl });
          }
        } catch { /* skip QR if canvas fails */ }
      }

      if (!isEstimation && signatureImage) {
        const sigY = isA5Pdf ? effectiveBottomY + 2 : Math.min(bottomBlockY + 2, 260);
        doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor('#1e293b');
        doc.text(`For ${shopName.toUpperCase()}`, W - margin, sigY, { align: 'right' });
        doc.setDrawColor('#94a3b8'); doc.setLineWidth(0.3);
        doc.line(W - margin - 45, sigY + (isA5Pdf ? 12 : 14), W - margin, sigY + (isA5Pdf ? 12 : 14));
        doc.setFontSize(8); doc.setTextColor('#475569');
        doc.text('Authorised Signatory', W - margin - 22.5, sigY + (isA5Pdf ? 16 : 18), { align: 'center' });
      }

      // Footer
      const footerBaseY = isA5Pdf
        ? (fitsHalfA4
            ? 141
            : Math.min(283, effectiveBottomY + (activeUpiId && grandTotal > 0 ? 27 : (!isEstimation && signatureImage ? 21 : 4))))
        : 283;
      doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor('#64748b');
      if (jurisdiction) {
        doc.text(jurisdiction.toUpperCase(), W / 2, footerBaseY, { align: 'center' });
      }
      doc.setFont('helvetica', 'normal'); doc.setTextColor('#94a3b8');
      doc.text(`This is a computer generated invoice | Thank you for partnering with ${settings?.shopName || 'POS Suite 360'}!`, W / 2, isA5Pdf ? footerBaseY + 4.5 : 288, { align: 'center' });

      const pdfBlob = doc.output('blob');
      const safeDocNo = sanitizeFileNamePart(invoiceNo, 'document');
      const docPrefix = isEstimation ? 'Estimation' : 'Invoice';
      await shareOrDownloadFile({
        blob: pdfBlob,
        fileName: `${docPrefix}_${safeDocNo}.pdf`,
        title: `${docPrefix} ${invoiceNo}`,
        text: `${docPrefix} #${invoiceNo} - ${currency} ${Number(grandTotal).toFixed(2)}`,
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Error generating/sharing PDF:', err);
        toast.error('Failed to share invoice PDF');
      }
    } finally {
      setIsSharing(false);
    }
  };

  const handleDownloadQR = async () => {
    const qrCanvas = document.getElementById('upi-qr-code-canvas') as HTMLCanvasElement;
    if (!qrCanvas) { toast.error('QR code is not available'); return; }
    setIsDownloadingQR(true);
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not get 2d context');
      const scale = 3;
      const width = 400 * scale; const height = 650 * scale;
      canvas.width = width; canvas.height = height;
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) => {
        ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
        ctx.fillStyle = fill; ctx.fill();
      };
      ctx.fillStyle = '#F8FAFC'; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#04325E'; ctx.fillRect(0, 0, width, 180 * scale);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff'; ctx.font = `bold ${22 * scale}px sans-serif`;
      ctx.fillText((settings?.shopName || 'POS Suite 360').toUpperCase(), width / 2, 70 * scale);
      ctx.fillStyle = '#94A3B8'; ctx.font = `bold ${13 * scale}px sans-serif`;
      (ctx as any).letterSpacing = `${2 * scale}px`;
      ctx.fillText('SCAN TO PAY', width / 2, 105 * scale);
      (ctx as any).letterSpacing = '0px';
      const cardMargin = 30 * scale; const cardY = 140 * scale;
      const cardWidth = width - cardMargin * 2; const cardHeight = 440 * scale;
      roundRect(ctx, cardMargin, cardY + 8 * scale, cardWidth, cardHeight, 16 * scale, '#E2E8F0');
      roundRect(ctx, cardMargin, cardY, cardWidth, cardHeight, 16 * scale, '#ffffff');
      const qrSize = 240 * scale; const qrX = (width - qrSize) / 2; const qrYPos = cardY + 30 * scale;
      ctx.drawImage(qrCanvas, qrX, qrYPos, qrSize, qrSize);
      let currentY = qrYPos + qrSize + 45 * scale;
      ctx.fillStyle = '#64748B'; ctx.font = `bold ${13 * scale}px sans-serif`;
      ctx.fillText(`INVOICE NO: #${invoiceNo}`, width / 2, currentY);
      currentY += 40 * scale;
      ctx.fillStyle = '#0F172A'; ctx.font = `bold ${26 * scale}px sans-serif`;
      ctx.fillText(`${currency} ${Number(grandTotal).toFixed(2)}`, width / 2, currentY);
      currentY += 45 * scale;
      const loadImage = (src: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
        const img = new Image(); img.crossOrigin = 'Anonymous';
        img.onload = () => resolve(img); img.onerror = reject; img.src = src;
      });
      try {
        const [gpayImg, phonepeImg, paytmImg, upiImg] = await Promise.all([
          loadImage('/icons/gpay.png'), loadImage('/icons/phonepe.png'),
          loadImage('/icons/paytm.png'), loadImage('/icons/upi.png')
        ]);
        const drawImageAspect = (img: HTMLImageElement, x: number, y: number, maxW: number, maxH: number) => {
          const ratio = Math.min(maxW / (img.width || 100), maxH / (img.height || 40));
          const fw = (img.width || 100) * ratio; const fh = (img.height || 40) * ratio;
          ctx.drawImage(img, x + (maxW - fw) / 2, y + (maxH - fh) / 2, fw, fh);
        };
        const iconSize = 44 * scale; const overlap = 14 * scale;
        const totalW = 4 * iconSize - 3 * overlap;
        let startX = (width - totalW) / 2;
        [gpayImg, phonepeImg, paytmImg, upiImg].forEach((img) => {
          ctx.beginPath(); ctx.arc(startX + iconSize / 2, currentY, iconSize / 2 + 1.5 * scale, 0, 2 * Math.PI);
          ctx.fillStyle = '#cbd5e1'; ctx.fill();
          ctx.beginPath(); ctx.arc(startX + iconSize / 2, currentY, iconSize / 2, 0, 2 * Math.PI);
          ctx.fillStyle = '#ffffff'; ctx.fill();
          ctx.save(); ctx.beginPath(); ctx.arc(startX + iconSize / 2, currentY, iconSize / 2, 0, 2 * Math.PI); ctx.clip();
          const p = 8 * scale;
          drawImageAspect(img, startX + p, currentY - iconSize / 2 + p, iconSize - p * 2, iconSize - p * 2);
          ctx.restore(); startX += iconSize - overlap;
        });
      } catch { ctx.fillStyle = '#16A34A'; ctx.font = `bold ${13 * scale}px sans-serif`; ctx.fillText('✓ ACCEPTING ALL UPI APPS', width / 2, currentY); }
      ctx.fillStyle = '#94A3B8'; ctx.font = `bold ${11 * scale}px sans-serif`;
      ctx.fillText('SECURE PAYMENTS BY POS SUITE 360', width / 2, height - 25 * scale);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = `QR_${invoiceNo}.png`;
        document.body.appendChild(link); link.click(); document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }, 'image/png');
    } catch (err) {
      toast.error('Failed to download QR');
    } finally {
      setIsDownloadingQR(false);
    }
  };

  const handleShareQR = async () => {
    const qrCanvas = document.getElementById('upi-qr-code-canvas') as HTMLCanvasElement;
    if (!qrCanvas) {
      toast.error('QR code is not available for this invoice');
      return;
    }

    setIsSharingQR(true);
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not get 2d context');

      const scale = 3;
      const width = 400 * scale;
      const height = 650 * scale;
      canvas.width = width;
      canvas.height = height;

      // Ensure high quality rendering
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // Helper function to draw rounded rectangles
      const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) => {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      };

      // 1. Background (Light Slate)
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, width, height);

      // 2. Header Area (Dark Blue)
      ctx.fillStyle = '#04325E';
      ctx.fillRect(0, 0, width, 180 * scale);

      // 3. Header Text
      ctx.textAlign = 'center';

      // Shop Name
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${22 * scale}px sans-serif`;
      ctx.fillText((settings?.shopName || 'POS Suite 360').toUpperCase(), width / 2, 70 * scale);

      // Subtitle
      ctx.fillStyle = '#94A3B8';
      ctx.font = `bold ${13 * scale}px sans-serif`;
      ctx.letterSpacing = `${2 * scale}px`; // Simulating letter spacing by adding spaces could be done, but standard canvas doesn't support letterSpacing directly in all old browsers. Modern browsers support ctx.letterSpacing.
      (ctx as any).letterSpacing = `${2 * scale}px`;
      ctx.fillText('SCAN TO PAY', width / 2, 105 * scale);
      (ctx as any).letterSpacing = '0px';

      // 4. Floating White Card
      const cardMargin = 30 * scale;
      const cardY = 140 * scale;
      const cardWidth = width - (cardMargin * 2);
      const cardHeight = 440 * scale;

      // Shadow (Draw a slightly offset gray rect)
      roundRect(ctx, cardMargin, cardY + 8 * scale, cardWidth, cardHeight, 16 * scale, '#E2E8F0');
      // Main Card
      roundRect(ctx, cardMargin, cardY, cardWidth, cardHeight, 16 * scale, '#ffffff');

      // 5. QR Code inside the card
      const qrSize = 240 * scale;
      const qrX = (width - qrSize) / 2;
      const qrY = cardY + 30 * scale;
      ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

      // 6. Payment Details inside card
      let currentY = qrY + qrSize + 45 * scale;

      ctx.fillStyle = '#64748B';
      ctx.font = `bold ${13 * scale}px sans-serif`;
      ctx.fillText(`INVOICE NO: #${invoiceNo}`, width / 2, currentY);

      currentY += 40 * scale;
      ctx.fillStyle = '#0F172A';
      ctx.font = `bold ${26 * scale}px sans-serif`;
      ctx.fillText(`${currency} ${Number(grandTotal).toFixed(2)}`, width / 2, currentY);

      currentY += 45 * scale;

      const loadImage = (src: string): Promise<HTMLImageElement> => {
        return new Promise((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'Anonymous';
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = src;
        });
      };

      try {
      const [gpayImg, phonepeImg, paytmImg, upiImg] = preloadedPayIconsRef.current
        ? preloadedPayIconsRef.current
        : await Promise.all([
            loadImage('/icons/gpay.png'),
            loadImage('/icons/phonepe.png'),
            loadImage('/icons/paytm.png'),
            loadImage('/icons/upi.png')
          ]);

        const drawImageAspect = (img: HTMLImageElement, x: number, y: number, maxWidth: number, maxHeight: number) => {
          let w = img.width || 100;
          let h = img.height || 40;
          const ratio = Math.min(maxWidth / w, maxHeight / h);
          const finalW = w * ratio;
          const finalH = h * ratio;
          const offsetX = x + (maxWidth - finalW) / 2;
          const offsetY = y + (maxHeight - finalH) / 2;
          ctx.drawImage(img, offsetX, offsetY, finalW, finalH);
        };

        const centerY = currentY;
        const iconSize = 44 * scale;
        const overlap = 14 * scale;
        const totalW = (4 * iconSize) - (3 * overlap);
        let startX = (width - totalW) / 2;

        const imgs = [gpayImg, phonepeImg, paytmImg, upiImg];
        imgs.forEach((img) => {
          // Draw a thin grey border circle to distinguish overlap
          ctx.beginPath();
          ctx.arc(startX + (iconSize / 2), centerY, (iconSize / 2) + (1.5 * scale), 0, 2 * Math.PI);
          ctx.fillStyle = '#cbd5e1';
          ctx.fill();

          // Draw inner white circle
          ctx.beginPath();
          ctx.arc(startX + (iconSize / 2), centerY, iconSize / 2, 0, 2 * Math.PI);
          ctx.fillStyle = '#ffffff';
          ctx.fill();

          // Create circular clipping path for the image
          ctx.save();
          ctx.beginPath();
          ctx.arc(startX + (iconSize / 2), centerY, iconSize / 2, 0, 2 * Math.PI);
          ctx.clip();

          // Draw the image inside (with padding)
          const padding = 8 * scale;
          drawImageAspect(img, startX + padding, centerY - (iconSize / 2) + padding, iconSize - (padding * 2), iconSize - (padding * 2));

          ctx.restore();

          startX += iconSize - overlap;
        });
      } catch (err) {
        console.error('Failed to load payment icons', err);
        ctx.fillStyle = '#16A34A';
        ctx.font = `bold ${13 * scale}px sans-serif`;
        ctx.fillText('✓ ACCEPTING ALL UPI APPS', width / 2, currentY);
      }

      // 7. Footer Watermark
      ctx.fillStyle = '#94A3B8';
      ctx.font = `bold ${11 * scale}px sans-serif`;
      ctx.fillText('SECURE PAYMENTS BY POS SUITE 360', width / 2, height - 25 * scale);

      const qrBlob = dataUrlToBlob(canvas.toDataURL('image/png'));
      const safeDocNo = sanitizeFileNamePart(invoiceNo, 'qr');
      await shareOrDownloadFile({
        blob: qrBlob,
        fileName: `Pay_${safeDocNo}.png`,
        title: `Pay Invoice ${invoiceNo}`,
        text: `UPI Payment QR for Invoice #${invoiceNo} (${currency} ${Number(grandTotal).toFixed(2)})`,
      });
    } catch (err) {
      console.error('Error sharing QR Code:', err);
      toast.error('Failed to share QR Code');
    } finally {
      setIsSharingQR(false);
    }
  };

  const ThermalContent = () => (
    <div className="w-full bg-white text-black text-[11px] p-2" style={{ fontFamily: 'monospace', maxWidth: '80mm' }}>
      <div className="text-center mb-2">
        {logoImage && <img src={logoImage} alt="Logo" className="h-10 mx-auto mb-1 object-contain" />}
        <p className="font-bold text-[13px] uppercase">{shopName}</p>
        {invoiceTitle && <p className="text-[10px]">{invoiceTitle}</p>}
        {shopAddress && <p className="text-[10px]">{shopAddress}</p>}
        {shopCityLine && <p className="text-[10px]">{shopCityLine}</p>}
        {shopPhone && <p className="text-[10px]">Tel: {shopPhone}</p>}
        {shopEmail && <p className="text-[10px]">Email: {shopEmail}</p>}
        {!isEstimation && shopGstin && <p className="text-[10px]">GSTIN: {shopGstin}</p>}
      </div>
      <div className="border-t border-dashed border-black my-1" />
      <div className="text-[10px] mb-1">
        <p className="font-bold">{isEstimation ? 'BILL' : 'INVOICE'}: #{invoiceNo}</p>
        <p>Date: {date}</p>
        {sale?.customer?.name !== 'Cash Customer' && <p>Customer: {customerName}</p>}
        {sale?.customer?.phone && sale?.customer?.name !== 'Cash Customer' && <p>Phone: {sale.customer.phone}</p>}
        {driverPhone && <p>Driver Ph: {driverPhone}</p>}
        {salesPersonPhone && <p>Sales Ph: {salesPersonPhone}</p>}
        <p>Payment: {sale?.paymentMode?.name || 'Cash'}</p>
      </div>
      <div className="border-t border-dashed border-black my-1" />
      <table className="w-full text-[10px]">
        <thead>
          <tr className="font-bold">
            <td className="pb-1">Item</td>
            <td className="pb-1 text-center">Qty</td>
            <td className="pb-1 text-right">Rate</td>
            <td className="pb-1 text-right">Amt</td>
          </tr>
        </thead>
        <tbody>
          {items.map((item: any, idx: number) => {
            const { exclRate, lineTotal } = getItemTaxDetails(item);
            return (
              <tr key={idx}>
                <td className="py-0.5 pr-1 max-w-[28mm] break-words">{item.isService ? (item.itemName || item.serviceItem?.name || '') : (item.product?.name || '')}</td>
                <td className="py-0.5 text-center whitespace-nowrap">
                  {item.quantity}{Number(item.freeQuantity) > 0 ? `+${Number(item.freeQuantity)}F` : ''} {item.isService ? 'Svc' : (item.product?.unit?.shortCode || '')}
                </td>
                <td className="py-0.5 text-right whitespace-nowrap">{exclRate.toFixed(2)}</td>
                <td className="py-0.5 text-right whitespace-nowrap font-bold">{lineTotal.toFixed(2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="border-t border-dashed border-black my-1" />
      <div className="text-[10px] space-y-0.5">
        <div className="flex justify-between"><span>Subtotal:</span><span>{subtotalVal.toFixed(2)}</span></div>
        {settings?.enableTax && Number(sale?.tax) > 0 && (
          <div className="flex justify-between"><span>Tax:</span><span>{Number(sale.tax).toFixed(2)}</span></div>
        )}
        {Number(sale?.discount) > 0 && (
          <div className="flex justify-between"><span>Discount:</span><span>-{Number(sale.discount).toFixed(2)}</span></div>
        )}
      </div>
      <div className="border-t border-black my-1" />
      <div className="flex justify-between font-bold text-[13px]">
        <span>TOTAL:</span>
        <span>{currency} {Number(grandTotal).toFixed(2)}</span>
      </div>
      <p className="text-[9px] mt-0.5">{numberToWords(grandTotal, isIndianCurrency)}</p>
      {activeUpiId && grandTotal > 0 && (
        <div className="flex flex-col items-center mt-2">
          <QRCodeCanvas
            id="upi-qr-code-canvas"
            value={`upi://pay?pa=${activeUpiId.trim()}&pn=${encodeURIComponent(settings?.shopName || 'Shop')}&tr=${encodeURIComponent(invoiceNo)}&am=${Number(grandTotal).toFixed(2)}&cu=INR`}
            size={120}
            level="M"
          />
          <p className="text-[9px] mt-0.5">UPI: {activeUpiId.trim()}</p>
        </div>
      )}
      <div className="border-t border-dashed border-black my-1" />
      <p className="text-center text-[10px]">Thank you! Visit again.</p>
    </div>
  );

  const isA5 = printFormat === 'a5';
  const isLongInvoice = isA5 ? items.length > 4 : items.length > 13;

  const InvoiceContent = () => (
    <div
      className={`invoice-print-sheet flex flex-col bg-white text-slate-800 ${hiddenRenderer ? 'w-[800px] min-h-[1100px] box-border p-10 text-[13px]' : isA5 ? 'flex-1 p-2 sm:p-5 text-[10px] print:p-0 print:text-[9.5px] print:leading-tight' : 'flex-1 p-2.5 sm:p-8 text-[11px] sm:text-[12px] print:p-0 print:text-[10px] print:leading-tight'} ${isLongInvoice ? 'print:block' : 'print:flex-1'} print:overflow-visible`}
      style={{ fontFamily: "'Inter', sans-serif" }}
    >
      {/* Header */}
      <div className={`print-avoid-break flex justify-between items-start gap-3 ${isA5 ? 'mb-2 sm:mb-3 print:mb-1.5' : 'mb-3 sm:mb-5 print:mb-2'}`}>
        <div className="flex items-start gap-3 sm:gap-4 print:gap-3">
          {logoImage && (
            <img src={logoImage} alt="Logo" className={`${isA5 ? 'max-h-10 max-w-[70px] print:max-h-9' : 'max-h-16 sm:max-h-20 max-w-[110px] sm:max-w-[150px] print:max-h-14 print:max-w-[120px]'} w-auto h-auto object-contain object-left shrink-0`} />
          )}
          <div>
            <h1 className={`${isA5 ? 'text-[15px] sm:text-[17px] print:text-[15px]' : logoImage ? 'text-base sm:text-xl print:text-lg' : 'text-xl sm:text-2xl print:text-xl'} font-bold text-[#04325E] uppercase tracking-tight leading-snug`}>{shopName}</h1>
            {invoiceTitle && <p className={`text-[#1A63A8] font-bold ${isA5 ? 'text-[9px] sm:text-[10px]' : 'text-xs sm:text-sm print:text-xs'} mt-0.5`}>{invoiceTitle}</p>}
            {(shopAddress || shopCityLine || shopPhone || shopEmail || (!isEstimation && shopGstin)) && (
              <div className={`${isA5 ? 'mt-1 text-[9px]' : 'mt-1 sm:mt-1.5 text-[10px] sm:text-xs print:mt-1 print:text-[10px]'} text-slate-700 leading-relaxed print:leading-snug`}>
                {shopAddress && <p>{shopAddress}</p>}
                {shopCityLine && <p className="font-semibold text-slate-700">{shopCityLine}</p>}
                {(shopPhone || shopEmail || (!isEstimation && shopGstin)) && (
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                    {shopPhone && <span>Tel: <strong className="text-slate-800">{shopPhone}</strong></span>}
                    {shopEmail && <span>Email: <strong className="text-slate-800">{shopEmail}</strong></span>}
                    {!isEstimation && shopGstin && <span>GSTIN: <strong className="text-slate-800">{shopGstin}</strong></span>}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="text-right shrink-0">
          <h2 className={`${isA5 ? 'text-[17px] sm:text-[19px] print:text-[17px]' : 'text-xl sm:text-3xl print:text-2xl'} font-black text-[#1A63A8] tracking-wider mb-0.5 sm:mb-1`}>{isEstimation ? 'BILL' : 'TAX INVOICE'}</h2>
          <p className={`font-bold text-slate-700 ${isA5 ? 'text-[9px] sm:text-[10px]' : 'text-xs sm:text-sm print:text-xs'}`}>{isEstimation ? 'Est No' : 'Invoice No'}: #{invoiceNo}</p>
        </div>
      </div>

      {/* Info Cards: Buyer & Invoice Details */}
      <div className={`print-avoid-break grid print:grid-cols-2 ${isA5 ? 'grid-cols-2 gap-2 mb-2 print:gap-1.5 print:mb-1.5' : 'grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-4 mb-3 sm:mb-4 print:gap-2.5 print:mb-2.5'}`}>
        <div className={`bg-slate-50 border border-slate-200/80 rounded-lg ${isA5 ? 'p-2 print:p-1.5' : 'p-2.5 sm:p-3.5 print:p-2.5'}`}>
          <h3 className={`${isA5 ? 'text-[10px]' : 'text-[9px]'} font-black text-[#1A63A8] uppercase tracking-widest mb-1 print:mb-0.5`}>Buyer / Billed To</h3>
          <p className={`font-bold text-slate-900 ${isA5 ? 'text-[10px] print:text-[9.5px]' : 'text-xs sm:text-sm print:text-xs'} mb-0.5`}>{customerName}</p>
          <div className={`${isA5 ? 'text-[9px] print:text-[8.5px]' : 'text-[10px] sm:text-[11px] print:text-[10px]'} text-slate-700 space-y-0.5 leading-snug`}>
            {sale?.customer?.address && <p>{sale.customer.address}</p>}
            {(custStateInfo.name || custStateInfo.code) && (
              <p className="flex flex-wrap gap-x-3">
                {custStateInfo.name && <span>State: <strong className="text-slate-800">{custStateInfo.name}</strong></span>}
                {custStateInfo.code && <span>State Code: <strong className="text-slate-800">{custStateInfo.code}</strong></span>}
              </p>
            )}
            {sale?.customer?.phone && <p>Phone: <strong className="text-slate-800">{sale.customer.phone}</strong></p>}
            {!isEstimation && sale?.customer?.gstNumber && <p>GSTIN: <strong className="text-slate-900">{sale.customer.gstNumber}</strong></p>}
          </div>
        </div>
        <div className={`bg-slate-50 border border-slate-200/80 rounded-lg ${isA5 ? 'p-2 print:p-1.5' : 'p-2.5 sm:p-3.5 print:p-2.5'}`}>
          <h3 className={`${isA5 ? 'text-[10px]' : 'text-[9px]'} font-black text-[#1A63A8] uppercase tracking-widest mb-1 print:mb-0.5`}>{isEstimation ? 'Estimation Details' : 'Invoice Details'}</h3>
          <div className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 sm:gap-y-1 print:gap-y-0.5 ${isA5 ? 'text-[9px] print:text-[8.5px]' : 'text-[10px] sm:text-[11px] print:text-[10px]'}`}>
            <span className="font-bold text-slate-600">{isEstimation ? 'Est No:' : 'Invoice No:'}</span>
            <span className="text-slate-900 font-bold">#{invoiceNo}</span>
            <span className="font-bold text-slate-600">Invoice Date:</span>
            <span className="text-slate-800 font-medium">{date}</span>
            {!isEstimation && sellerPan && (
              <>
                <span className="font-bold text-slate-600">PAN No:</span>
                <span className="text-slate-800 font-semibold uppercase">{sellerPan}</span>
              </>
            )}
            {driverPhone && (
              <>
                <span className="font-bold text-slate-600">Driver Phone:</span>
                <span className="text-slate-800 font-semibold">{driverPhone}</span>
              </>
            )}
            {salesPersonPhone && (
              <>
                <span className="font-bold text-slate-600">Sales Person Phone:</span>
                <span className="text-slate-800 font-semibold">{salesPersonPhone}</span>
              </>
            )}
            <span className="font-bold text-slate-600">Payment Mode:</span>
            <span className="text-slate-800 capitalize font-medium">{sale?.paymentMode?.name || 'Cash'}</span>
            {Number(sale?.customer?.openingBalance) > 0 && (
              <>
                <span className="font-bold text-slate-600">Pending Bal:</span>
                <span className="text-slate-800 font-semibold">{currency} {Number(sale.customer.openingBalance).toFixed(2)}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Items Table */}
      <div className={`border border-slate-200 rounded-lg ${isA5 ? 'mb-2 print:mb-1.5' : 'mb-3 sm:mb-4 print:mb-2.5'} overflow-x-auto print:overflow-visible`}>
        <table className="w-full text-left border-collapse">
          <thead className={`bg-[#2D6AA1] text-white uppercase tracking-wider ${isA5 ? 'text-[7.5px] print:text-[7.5px]' : 'text-[7.5px] sm:text-[9.5px] print:text-[8.5px]'}`}>
            <tr>
              <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-0.5 w-[5%]' : 'py-2 px-1 sm:py-2.5 sm:px-2 print:py-1.5 print:px-1.5 w-[6%]'} font-bold text-center`}>S.No</th>
              <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-1' : 'py-2 px-1.5 sm:py-2.5 sm:px-2.5 print:py-1.5 print:px-2'} font-bold`}>Description of Goods</th>
              <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-0.5' : 'py-2 px-1 sm:py-2.5 sm:px-2 print:py-1.5 print:px-1.5'} font-bold text-center`}>HSN</th>
              <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-0.5' : 'py-2 px-1 sm:py-2.5 sm:px-2 print:py-1.5 print:px-1.5'} font-bold text-center`}>Qty</th>
              <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-0.5' : 'py-2 px-1 sm:py-2.5 sm:px-2 print:py-1.5 print:px-1.5'} font-bold text-right`}>Rate</th>
              {showTaxColumns && <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-0.5' : 'py-2 px-1 sm:py-2.5 sm:px-2 print:py-1.5 print:px-1.5'} font-bold text-center whitespace-nowrap`}>GST Rate</th>}
              {showTaxColumns && <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-0.5' : 'py-2 px-1 sm:py-2.5 sm:px-2 print:py-1.5 print:px-1.5'} font-bold text-right whitespace-nowrap`}>GST Amt</th>}
              {showMrpColumn && <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-0.5' : 'py-2 px-1 sm:py-2.5 sm:px-2 print:py-1.5 print:px-1.5'} font-bold text-right`}>MRP</th>}
              <th className={`${isA5 ? 'py-1.5 px-1 print:py-1 print:px-1' : 'py-2 px-1.5 sm:py-2.5 sm:px-2.5 print:py-1.5 print:px-2'} font-bold text-right`}>Amount</th>
            </tr>
          </thead>
          <tbody className={`divide-y divide-slate-100 ${isA5 ? 'text-[8.5px] print:text-[8px]' : 'text-[8.5px] sm:text-[10.5px] print:text-[9.5px]'}`}>
            {items.map((item: any, idx: number) => {
              const displayName = item.isService 
                ? (item.itemName || item.serviceItem?.name || '')
                : (item.product?.name || '');
              const { itemTax, gstRate, exclRate, lineTotal } = getItemTaxDetails(item);
              const formattedGstRate = `${Math.round(gstRate * 100) / 100}%`;
              const mrpVal = Number(!item.isService ? item.product?.mrp : 0) || 0;
              return (
                <tr key={idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}>
                  <td className={`${isA5 ? 'py-1 px-0.5 print:py-0.5 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1 print:px-1.5'} text-center text-slate-500 font-medium`}>{idx + 1}</td>
                  <td className={`${isA5 ? 'py-1 px-1 print:py-0.5 print:px-1' : 'py-1.5 px-1.5 sm:py-2 sm:px-2.5 print:py-1 print:px-2'}`}>
                    <span className="font-bold text-slate-800 break-words">{displayName}</span>
                    {!item.isService && item.product?.code && (
                      <span className={`text-slate-500 ${isA5 ? 'text-[8px]' : 'text-[7.5px] sm:text-[9px] print:text-[8.5px]'} ml-1 whitespace-nowrap`}>({item.product.code})</span>
                    )}
                  </td>
                  <td className={`${isA5 ? 'py-1 px-0.5 print:py-0.5 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1 print:px-1.5'} text-center text-slate-600`}>{!item.isService ? (item.product?.hsnCode || '-') : '-'}</td>
                  <td className={`${isA5 ? 'py-1 px-0.5 print:py-0.5 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1 print:px-1.5'} text-center text-slate-700 font-medium whitespace-nowrap`}>
                    {Number(item.quantity || 0)} {item.isService ? 'Svc' : (item.product?.unit?.shortCode || 'Nos')}
                    {Number(item.freeQuantity) > 0 && (
                      <span className={`ml-1 ${isA5 ? 'text-[9px] sm:text-[10px]' : 'text-[8px] sm:text-[9px]'} font-bold text-emerald-700`}>
                        (+{Number(item.freeQuantity)} Free)
                      </span>
                    )}
                  </td>
                  <td className={`${isA5 ? 'py-1 px-0.5 print:py-0.5 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1 print:px-1.5'} text-right text-slate-700 whitespace-nowrap`}>{exclRate.toFixed(2)}</td>
                  {showTaxColumns && (
                    <td className={`${isA5 ? 'py-1 px-0.5 print:py-0.5 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1 print:px-1.5'} text-center text-slate-600 whitespace-nowrap`}>
                      {formattedGstRate}
                    </td>
                  )}
                  {showTaxColumns && (
                    <td className={`${isA5 ? 'py-1 px-0.5 print:py-0.5 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1 print:px-1.5'} text-right text-slate-700 whitespace-nowrap`}>{itemTax.toFixed(2)}</td>
                  )}
                  {showMrpColumn && (
                    <td className={`${isA5 ? 'py-1 px-0.5 print:py-0.5 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1 print:px-1.5'} text-right text-slate-500 whitespace-nowrap`}>
                      {mrpVal > 0 ? mrpVal.toFixed(2) : '-'}
                    </td>
                  )}
                  <td className={`${isA5 ? 'py-1 px-1 print:py-0.5 print:px-1' : 'py-1.5 px-1.5 sm:py-2 sm:px-2.5 print:py-1 print:px-2'} text-right font-bold text-slate-900 whitespace-nowrap`}>{lineTotal.toFixed(2)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className={`bg-[#F0F5FA] border-t-2 border-[#1A63A8] text-black font-bold ${isA5 ? 'text-[8.5px] print:text-[8px]' : 'text-[8.5px] sm:text-[10.5px] print:text-[9.5px]'}`} style={{ color: '#000000' }}>
              <td className={`${isA5 ? 'py-1 px-0.5 print:py-1 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1.5 print:px-1.5'} text-center`}></td>
              <td className={`${isA5 ? 'py-1 px-1 print:py-1 print:px-1' : 'py-1.5 px-1.5 sm:py-2 sm:px-2.5 print:py-1.5 print:px-2'} uppercase tracking-wide`}>Total</td>
              <td className={`${isA5 ? 'py-1 px-0.5 print:py-1 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1.5 print:px-1.5'}`}></td>
              <td className={`${isA5 ? 'py-1 px-0.5 print:py-1 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1.5 print:px-1.5'} text-center whitespace-nowrap`}>
                {Number(totalQty).toFixed(2)}
                {totalFreeQty > 0 && (
                  <span className={`ml-1 ${isA5 ? 'text-[9px] sm:text-[10px]' : 'text-[8px] sm:text-[9px]'} text-emerald-700`}>(+{totalFreeQty} Free)</span>
                )}
              </td>
              <td className={`${isA5 ? 'py-1 px-0.5 print:py-1 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1.5 print:px-1.5'}`}></td>
              {showTaxColumns && <td className={`${isA5 ? 'py-1 px-0.5 print:py-1 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1.5 print:px-1.5'}`}></td>}
              {showTaxColumns && <td className={`${isA5 ? 'py-1 px-0.5 print:py-1 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1.5 print:px-1.5'} text-right whitespace-nowrap`}>{totalItemsTax.toFixed(2)}</td>}
              {showMrpColumn && <td className={`${isA5 ? 'py-1 px-0.5 print:py-1 print:px-0.5' : 'py-1.5 px-1 sm:py-2 sm:px-2 print:py-1.5 print:px-1.5'}`}></td>}
              <td className={`${isA5 ? 'py-1 px-1 print:py-1 print:px-1' : 'py-1.5 px-1.5 sm:py-2 sm:px-2.5 print:py-1.5 print:px-2'} text-right whitespace-nowrap`}>{currency} {totalItemsLineAmount.toFixed(2)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Totals & Left Details Grid */}
      <div className={`print-avoid-break grid gap-3 ${
        (hasBankDetails || hasTerms)
          ? (isA5 ? 'grid-cols-[1fr_200px] mb-2 print:gap-2 print:mb-1.5' : 'grid-cols-1 sm:grid-cols-[1fr_320px] print:grid-cols-[1fr_290px] sm:gap-5 print:gap-3 mb-3 print:mb-2')
          : (isA5 ? 'grid-cols-[200px] justify-end mb-2 print:mb-1.5' : 'grid-cols-1 sm:grid-cols-[320px] print:grid-cols-[290px] sm:justify-end print:justify-end mb-3 print:mb-2')
      }`}>
        {/* Left: Bank Details + Terms */}
        {(hasBankDetails || hasTerms) && (
        <div className="flex flex-col gap-2 print:gap-1.5 order-2 sm:order-1 print:order-1">
          {hasBankDetails && (
            <div className={`bg-slate-50 border border-slate-200/80 rounded-lg ${isA5 ? 'p-2 print:p-1.5' : 'p-2.5 sm:p-3 print:p-2'}`}>
              <h3 className={`${isA5 ? 'text-[10px]' : 'text-[9px]'} font-bold text-[#1A63A8] uppercase tracking-widest mb-1 print:mb-0.5`}>Company&apos;s Bank Details</h3>
              <div className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 ${isA5 ? 'text-[9px] print:text-[8.5px]' : 'text-[10px] sm:text-[11px] print:text-[9.5px]'} text-slate-700`}>
                {bankName && (
                  <>
                    <span className="font-bold text-slate-600">Bank Name:</span>
                    <span className="font-semibold text-slate-900">{bankName}</span>
                  </>
                )}
                {bankAccountNo && (
                  <>
                    <span className="font-bold text-slate-600">Account No:</span>
                    <span className="font-semibold text-slate-900">{bankAccountNo}</span>
                  </>
                )}
                {bankBranchIfsc && (
                  <>
                    <span className="font-bold text-slate-600">Branch &amp; IFSC Code:</span>
                    <span className="font-semibold text-slate-900">{bankBranchIfsc}</span>
                  </>
                )}
              </div>
            </div>
          )}

          {hasTerms && (
            <div className={`bg-slate-50 border border-slate-200/80 rounded-lg ${isA5 ? 'p-2 print:p-1.5' : 'p-2.5 sm:p-3 print:p-2'} flex-1 flex flex-col`}>
              <h3 className={`${isA5 ? 'text-[10px]' : 'text-[9px]'} font-bold text-[#1A63A8] uppercase tracking-widest mb-1 print:mb-0.5`}>Terms &amp; Conditions</h3>
              <div
                className={`${isA5 ? 'text-[9px] print:text-[8.5px]' : 'text-[10px] sm:text-[10.5px] print:text-[9.5px]'} text-slate-700 font-medium prose prose-sm max-w-none html-content flex-1`}
                dangerouslySetInnerHTML={{ __html: settings?.invoiceNotes || '' }}
              />
            </div>
          )}
        </div>
        )}

        {/* Right: Calculation Summary */}
        <div className="flex flex-col justify-start order-1 sm:order-2 print:order-2">
          <div className={`bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg ${isA5 ? 'pt-2 pb-1 print:pt-1.5 print:pb-0.5' : 'pt-2.5 pb-1.5 print:pt-2 print:pb-1'} flex flex-col`}>
            <div className={`${isA5 ? 'space-y-0.5 text-[9.5px] px-2 mb-1 print:text-[9px]' : 'space-y-1.5 text-[11px] sm:text-[12px] px-3 sm:px-4 mb-2 print:space-y-1 print:text-[10px] print:px-3 print:mb-1.5'}`}>
              <div className="flex justify-between text-[#334155]">
                <span>{showTaxColumns ? 'Taxable Amount:' : 'Amount:'}</span>
                <span className="font-semibold">{subtotalVal.toFixed(2)}</span>
              </div>
              {discountVal > 0 && (
                <>
                  <div className="flex justify-between text-[#334155]">
                    <span>Discount:</span>
                    <span className="font-semibold">-{discountVal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-[#334155] border-t border-slate-200 pt-1 font-semibold">
                    <span>{showTaxColumns ? 'Taxable Total:' : 'Total:'}</span>
                    <span>{taxableTotalVal.toFixed(2)}</span>
                  </div>
                </>
              )}
              {showTaxColumns && totalTaxVal > 0 && (
                <>
                  <div className="flex justify-between text-[#334155]">
                    <span>Sales CGST:</span>
                    <span className="font-semibold">{cgstTotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-[#334155]">
                    <span>Sales SGST:</span>
                    <span className="font-semibold">{sgstTotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-[#334155]">
                    <span>Sales IGST:</span>
                    <span className="font-semibold">{igstTotal.toFixed(2)}</span>
                  </div>
                </>
              )}
              {freightVal > 0 && (
                <div className="flex justify-between text-[#334155]">
                  <span>Freight Charges (+):</span>
                  <span className="font-semibold">{freightVal.toFixed(2)}</span>
                </div>
              )}
              {/* Round Off hidden on invoice */}
            </div>
            <div className={`bg-[#F0F5FA] border-t-2 border-[#1A63A8] ${isA5 ? 'px-2 py-1 print:py-1' : 'px-3 py-2 sm:px-4 sm:py-2.5 print:px-3 print:py-1.5'} flex justify-between items-center text-[#04325E] rounded-b-md`}>
              <span className={`font-bold ${isA5 ? 'text-[11px] print:text-[10px]' : 'text-xs sm:text-[14px] print:text-[12px]'}`}>Total Due:</span>
              <span className={`font-black tracking-tight ${isA5 ? 'text-[11px] print:text-[10px]' : 'text-sm sm:text-[15px] print:text-[13px]'}`}>{currency} {grandTotal.toFixed(2)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Amount Chargeable in words + E. & O.E */}
      <div className={`print-avoid-break bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg ${isA5 ? 'px-2 py-1.5 mb-2 print:py-1 print:mb-1.5' : 'px-3 py-2 sm:px-4 mb-3 print:px-3 print:py-1.5 print:mb-2'} flex justify-between items-start gap-2`}>
        <div>
          <p className={`${isA5 ? 'text-[9px] sm:text-[10px]' : 'text-[8px] sm:text-[9px]'} font-bold text-slate-500 uppercase tracking-wider`}>Amount Chargeable (in words)</p>
          <p className={`${isA5 ? 'text-[9px] print:text-[8.5px]' : 'text-[10px] sm:text-[11px] print:text-[10px]'} font-extrabold text-[#04325E] uppercase mt-0.5`}>
            {numberToWords(grandTotal, isIndianCurrency)}
          </p>
        </div>
        <span className={`${isA5 ? 'text-[9px] sm:text-[10px]' : 'text-[8px] sm:text-[9px]'} font-bold text-slate-600 shrink-0`}>E. &amp; O.E</span>
      </div>

      {/* GST Rate-wise Tax Breakdown Table */}
      {showTaxColumns && taxBreakdownRows.length > 0 && (
        <div className={`print-avoid-break border border-slate-200 rounded-lg ${isA5 ? 'mb-2 print:mb-1.5' : 'mb-3 print:mb-2'} overflow-x-auto print:overflow-visible`}>
          <table className="w-full text-center border-collapse">
            <thead className={`bg-[#2D6AA1] text-white uppercase tracking-wider ${isA5 ? 'text-[7.5px] print:text-[7.5px]' : 'text-[7px] sm:text-[8.5px] print:text-[7.5px]'}`}>
              <tr>
                <th rowSpan={2} className="py-1.5 px-2 print:py-1 print:px-1.5 font-bold text-left border-r border-white/20">GST Rate</th>
                <th rowSpan={2} className="py-1.5 px-2 print:py-1 print:px-1.5 font-bold text-right border-r border-white/20">Taxable Value</th>
                <th colSpan={2} className="py-1 px-2 print:py-0.5 print:px-1.5 font-bold border-b border-r border-white/20">CGST</th>
                <th colSpan={2} className="py-1 px-2 print:py-0.5 print:px-1.5 font-bold border-b border-r border-white/20">SGST</th>
                <th colSpan={2} className="py-1 px-2 print:py-0.5 print:px-1.5 font-bold border-b border-white/20">IGST</th>
              </tr>
              <tr>
                <th className="py-1 px-1.5 print:py-0.5 print:px-1 font-bold border-r border-white/20">Rate</th>
                <th className="py-1 px-1.5 print:py-0.5 print:px-1 font-bold text-right border-r border-white/20">Amount</th>
                <th className="py-1 px-1.5 print:py-0.5 print:px-1 font-bold border-r border-white/20">Rate</th>
                <th className="py-1 px-1.5 print:py-0.5 print:px-1 font-bold text-right border-r border-white/20">Amount</th>
                <th className="py-1 px-1.5 print:py-0.5 print:px-1 font-bold border-r border-white/20">Rate</th>
                <th className="py-1 px-1.5 print:py-0.5 print:px-1 font-bold text-right">Amount</th>
              </tr>
            </thead>
            <tbody className={`divide-y divide-slate-100 ${isA5 ? 'text-[8.5px] print:text-[8px]' : 'text-[8px] sm:text-[10px] print:text-[9px]'}`}>
              {taxBreakdownRows.map((row, idx) => (
                <tr key={idx} className="bg-white">
                  <td className="py-1.5 px-2 print:py-1 print:px-1.5 text-left font-semibold text-slate-800">GST {row.rate} %</td>
                  <td className="py-1.5 px-2 print:py-1 print:px-1.5 text-right text-slate-700">{row.taxable.toFixed(2)}</td>
                  <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-slate-600">{isIntraState ? `${row.rate / 2} %` : '0 %'}</td>
                  <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-right text-slate-700">{row.cgst.toFixed(2)}</td>
                  <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-slate-600">{isIntraState ? `${row.rate / 2} %` : '0 %'}</td>
                  <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-right text-slate-700">{row.sgst.toFixed(2)}</td>
                  <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-slate-600">{!isIntraState ? `${row.rate} %` : '0 %'}</td>
                  <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-right text-slate-700">{row.igst.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={`bg-[#F0F5FA] border-t border-[#1A63A8] text-black font-bold ${isA5 ? 'text-[8.5px] print:text-[8px]' : 'text-[8px] sm:text-[10px] print:text-[9px]'}`} style={{ color: '#000000' }}>
                <td className="py-1.5 px-2 print:py-1 print:px-1.5 text-left">Total</td>
                <td className="py-1.5 px-2 print:py-1 print:px-1.5 text-right">{taxBreakdownRows.reduce((s, r) => s + r.taxable, 0).toFixed(2)}</td>
                <td className="py-1.5 px-1.5 print:py-1 print:px-1"></td>
                <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-right">{taxBreakdownRows.reduce((s, r) => s + r.cgst, 0).toFixed(2)}</td>
                <td className="py-1.5 px-1.5 print:py-1 print:px-1"></td>
                <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-right">{taxBreakdownRows.reduce((s, r) => s + r.sgst, 0).toFixed(2)}</td>
                <td className="py-1.5 px-1.5 print:py-1 print:px-1"></td>
                <td className="py-1.5 px-1.5 print:py-1 print:px-1 text-right">{taxBreakdownRows.reduce((s, r) => s + r.igst, 0).toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
          <div className={`bg-slate-50 border-t border-slate-200 ${isA5 ? 'px-2 py-1 text-[8.5px]' : 'px-3 py-1.5 print:px-2.5 print:py-1 text-[9px] sm:text-[10px] print:text-[9px]'} flex flex-wrap gap-x-2`}>
            <span className="font-bold text-slate-600">Tax Amount (in words):</span>
            <span className="font-extrabold text-[#1A63A8] uppercase">{numberToWords(totalTaxVal, isIndianCurrency)}</span>
          </div>
        </div>
      )}

      {/* Bottom Bar & Footer kept together so signature never orphans */}
      <div className="mt-auto print-avoid-break">
        {((activeUpiId && grandTotal > 0) || (!isEstimation && signatureImage)) && (
        <div className="pt-2 print:pt-1 flex flex-col sm:flex-row print:flex-row justify-between items-stretch sm:items-end print:items-end gap-3">
          <div>
            {activeUpiId && grandTotal > 0 && (
              <div className={`bg-slate-50 border border-slate-200/80 rounded-lg ${isA5 ? 'p-1.5' : 'p-2 sm:p-2.5 print:p-1.5'} flex items-center gap-2.5`}>
                <div className="bg-white p-1 rounded border border-slate-200 shadow-sm shrink-0">
                  <QRCodeCanvas
                    id="upi-qr-code-canvas"
                    value={`upi://pay?pa=${activeUpiId}&pn=${encodeURIComponent(shopName)}&tr=${encodeURIComponent(invoiceNo)}&am=${Number(grandTotal).toFixed(2)}&cu=INR`}
                    size={900}
                    level="M"
                    style={{ width: isA5 ? 40 : 48, height: isA5 ? 40 : 48 }}
                  />
                </div>
                <div>
                  <p className={`${isA5 ? 'text-[10px]' : 'text-[9px]'} font-bold text-slate-800 uppercase tracking-widest`}>Scan to Pay</p>
                  <p className={`${isA5 ? 'text-[9px]' : 'text-[8px]'} text-slate-500 mt-0.5`}>UPI: {activeUpiId}</p>
                </div>
              </div>
            )}
          </div>

          {!isEstimation && signatureImage && (
            <div className="text-right relative ml-auto">
              <p className={`${isA5 ? 'text-[9px] mb-5 print:mb-4' : 'text-[9px] sm:text-[10px] mb-7 sm:mb-9 print:mb-6'} font-bold text-[#04325E] uppercase`}>
                For {shopName}
              </p>
              <img src={signatureImage} alt="Authorised Signature" className={`absolute right-4 object-contain opacity-90 mix-blend-multiply ${isA5 ? 'bottom-4 h-7 print:h-6' : 'bottom-5 h-8 sm:h-9 print:h-7'}`} />
              <div className="inline-block border-t border-slate-400 pt-1 px-4 sm:px-6 min-w-[130px] sm:min-w-[160px]">
                <p className={`${isA5 ? 'text-[9px] sm:text-[10.5px]' : 'text-[8px] sm:text-[9.5px]'} font-bold text-slate-700 text-center`}>Authorised Signatory</p>
              </div>
            </div>
          )}
        </div>
        )}

        {/* Footer */}
        <div className={`${isA5 ? 'mt-2 print:mt-1.5 text-[9.5px] sm:text-[10px] print:text-[9px]' : 'mt-3 sm:mt-4 print:mt-2 text-[8.5px] sm:text-[9px] print:text-[8px]'} text-center font-medium text-slate-600 border-t border-slate-200 pt-2 print:pt-1.5 space-y-0.5`}>
          {jurisdiction && (
            <p className="font-bold text-slate-700 uppercase tracking-wide">{jurisdiction}</p>
          )}
          <p className="text-slate-500">This is a computer generated invoice | Thank you for partnering with {shopName}!</p>
        </div>
      </div>
    </div>
  );

  if (hiddenRenderer) {
    return (
      <div id="hidden-printable-invoice" className="fixed top-0 left-0 bg-white" style={{ zIndex: -9999 }}>
        <InvoiceContent />
      </div>
    );
  }

  return createPortal(
    <div id="invoice-print-portal" className={`fixed inset-0 z-[9999] flex items-center justify-center p-1 sm:p-4 print:static print:block print:bg-transparent print:m-0 print:p-0 ${autoPrint ? 'opacity-0 pointer-events-none print:opacity-100' : 'bg-black/60'}`}>
      <div id="invoice-print-portal-card" className={`bg-white w-full max-w-4xl h-[98vh] sm:h-auto sm:max-h-[90vh] flex flex-col rounded-lg sm:rounded-xl relative print:w-full print:max-w-none print:max-h-none print:rounded-none print:shadow-none print:h-auto print:min-h-0 ${!autoPrint && 'shadow-2xl'}`}>

        {/* Header - Screen Only */}
        {!autoPrint && (
          <div className="flex justify-between items-center bg-[#111827] text-white px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-t-lg sm:rounded-t-xl print:hidden shrink-0">
            <div className="flex items-center gap-2 font-bold text-xs sm:text-sm truncate">
              <Printer size={16} className="text-blue-400 shrink-0" />
              <span className="truncate">Print {isEstimation ? 'Estimation' : 'Invoice'} - {invoiceNo}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleWhatsApp}
                disabled={isSharing}
                className="bg-[#25D366] hover:bg-[#1EBE55] disabled:opacity-70 text-white px-2.5 sm:px-3 py-1 rounded flex items-center gap-1.5 text-[11px] sm:text-[12px] font-bold transition-colors"
              >
                {isSharing ? <Loader2 size={14} className="animate-spin" /> : <Share2 size={14} />}
                <span>{isSharing ? 'Sharing...' : 'Share Invoice'}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1 text-gray-400 hover:text-white hover:bg-gray-800 rounded transition-colors"
                title="Close"
              >
                <X size={18} />
              </button>
            </div>
          </div>
        )}

        {/* Print format & pagination style injection */}
        <style>{`
          .invoice-print-sheet table tfoot td,
          .invoice-print-sheet table tfoot th {
            color: #000000 !important;
          }
          @media print {
            @page {
              size: ${printFormat === 'thermal' ? '80mm auto' : printFormat === 'a5' ? 'A5 landscape' : 'A4 portrait'};
              margin: ${printFormat === 'thermal' ? '3mm' : printFormat === 'a5' ? '5mm 6mm' : '7mm 8mm'};
            }
            html, body {
              height: auto !important;
              min-height: 0 !important;
              margin: 0 !important;
              padding: 0 !important;
              background: #ffffff !important;
              overflow: visible !important;
            }
            body > *:not(#invoice-print-portal) {
              display: none !important;
            }
            #invoice-print-portal {
              position: static !important;
              display: block !important;
              width: 100% !important;
              height: auto !important;
              min-height: 0 !important;
              max-height: none !important;
              margin: 0 !important;
              padding: 0 !important;
              background: #ffffff !important;
              overflow: visible !important;
            }
            #invoice-print-portal-card {
              position: static !important;
              display: block !important;
              width: 100% !important;
              max-width: none !important;
              height: auto !important;
              min-height: 0 !important;
              max-height: none !important;
              margin: 0 !important;
              padding: 0 !important;
              border-radius: 0 !important;
              box-shadow: none !important;
              overflow: visible !important;
            }
            #printable-invoice {
              display: block !important;
              width: 100% !important;
              height: auto !important;
              min-height: 0 !important;
              max-height: none !important;
              margin: 0 !important;
              padding: 0 !important;
              background: #ffffff !important;
              overflow: visible !important;
            }
            #invoice-print-portal-paper {
              width: 100% !important;
              max-width: none !important;
              height: auto !important;
              box-shadow: none !important;
              overflow: visible !important;
            }
            .invoice-print-sheet {
              overflow: visible !important;
            }
            .invoice-print-sheet thead {
              display: table-header-group;
            }
            .invoice-print-sheet tfoot {
              display: table-row-group;
            }
            .invoice-print-sheet tr {
              break-inside: avoid;
              page-break-inside: avoid;
            }
            .print-avoid-break {
              break-inside: avoid;
              page-break-inside: avoid;
            }
          }
        `}</style>

        {/* Printable Area */}
        <div id="printable-invoice" className="flex-1 min-h-0 overflow-auto bg-gray-200 p-1 sm:p-8 print:p-0 print:bg-white flex items-start justify-center print:overflow-visible">
          <div id="invoice-print-portal-paper" className={`bg-white shadow-sm flex flex-col shrink-0 print:w-full print:max-w-none print:shadow-none ${printFormat === 'thermal'
              ? 'w-[80mm] min-h-0 print:min-h-0'
              : printFormat === 'a5'
                ? `w-full max-w-[210mm] sm:w-[210mm] min-h-0 sm:min-h-[148mm] ${isLongInvoice ? 'print:block print:min-h-0' : 'print:min-h-[132mm]'}`
                : `w-full max-w-[210mm] sm:w-[210mm] min-h-0 sm:min-h-[297mm] ${isLongInvoice ? 'print:block print:min-h-0' : 'print:min-h-[272mm]'}`
            }`}>
            {printFormat === 'thermal' ? <ThermalContent /> : <InvoiceContent />}
          </div>
        </div>

        {/* Footer Actions - Screen Only */}
        {!autoPrint && (
          <div className="flex flex-wrap justify-between items-center gap-2 p-2.5 sm:p-3 bg-gray-50 border-t border-gray-200 rounded-b-lg sm:rounded-b-xl print:hidden shrink-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-1 sm:flex-initial">
              <button
                type="button"
                onClick={handleWhatsApp}
                disabled={isSharing}
                className="bg-[#25D366] hover:bg-[#128C7E] disabled:opacity-70 text-white px-2.5 sm:px-3 py-2 rounded-lg flex items-center justify-center gap-1.5 font-bold text-[11px] sm:text-[12px] transition-colors shadow-sm flex-1 sm:flex-initial"
              >
                {isSharing ? (
                  <><Loader2 size={14} className="animate-spin" /> Sharing...</>
                ) : (
                  <><Share2 size={14} /> <span>Share Invoice</span></>
                )}
              </button>
              {showPaymentInfo && activeUpiId && grandTotal > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleShareQR}
                    disabled={isSharingQR}
                    className="bg-[#38BDF8] hover:bg-[#0EA5E9] disabled:opacity-70 text-white px-2.5 sm:px-3 py-2 rounded-lg flex items-center justify-center gap-1.5 font-bold text-[11px] sm:text-[12px] transition-colors shadow-sm"
                  >
                    {isSharingQR ? (
                      <><Loader2 size={14} className="animate-spin" /> <span className="hidden sm:inline">Preparing...</span></>
                    ) : (
                      <><QrCode size={14} /> <span className="hidden sm:inline">Share QR</span></>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadQR}
                    disabled={isDownloadingQR}
                    className="bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-70 text-white px-2.5 sm:px-3 py-2 rounded-lg flex items-center justify-center gap-1.5 font-bold text-[11px] sm:text-[12px] transition-colors shadow-sm"
                  >
                    {isDownloadingQR ? (
                      <><Loader2 size={14} className="animate-spin" /> <span className="hidden sm:inline">Downloading...</span></>
                    ) : (
                      <><Download size={14} /> <span className="hidden sm:inline">Download QR</span></>
                    )}
                  </button>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => window.print()}
                className="bg-[#04325E] hover:bg-[#032341] text-white px-3 sm:px-4 py-2 rounded-lg font-bold flex items-center gap-1.5 text-[11px] sm:text-[12px] shadow-sm"
              >
                <Printer size={14} /> <span>Print</span><span className="hidden sm:inline"> / Save PDF</span>
              </button>
              <button onClick={onClose} className="px-3 sm:px-4 py-2 bg-slate-600 hover:bg-slate-700 text-white font-bold rounded-lg text-[11px] sm:text-[12px] shadow-sm">
                Close
              </button>
            </div>
          </div>
        )}

        {/* Hidden container for PDF generation */}
        <div style={{ display: 'none' }}>
          <div id="pdf-invoice-content">
            <div className="w-[800px] bg-white">
              <InvoiceContent />
            </div>
          </div>
        </div>

      </div>
    </div>,
    document.body
  );
};

export default InvoicePrintModal;
