import { useQuery } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { X, Printer, FileText, CheckCircle2, Loader2 } from 'lucide-react';
import api from '../../services/api';
import { useSettings } from '../../contexts/SettingsContext';
import { useState } from 'react';
import InvoicePrintModal from '../../components/InvoicePrintModal';
import jsPDF from 'jspdf';
import toast from 'react-hot-toast';
import { sanitizeFileNamePart, shareOrDownloadFile } from '../../utils/shareFile';
import { cleanSettingText } from '../../utils/settingsDisplay';

interface Props {
  saleId: number;
  onClose: () => void;
}

export default function ViewSalesModal({ saleId, onClose }: Props) {
  const { settings, formatCurrency } = useSettings();
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

  const { data: sale, isLoading } = useQuery({
    queryKey: ['sales', saleId],
    queryFn: async () => (await api.get(`/sales/${saleId}`)).data,
    enabled: !!saleId,
  });

  const handleShare = async () => {
    if (!sale) return;
    setIsSharing(true);
    const invoiceNo = sale.invoiceNo || '';
    const date = sale.date ? new Date(sale.date).toISOString().split('T')[0] : '';
    const customerName = sale.customer?.name || 'CASH A/C';
    const items = sale.items || [];
    const grandTotal = sale.grandTotal || 0;
    const currency = settings?.currencySymbol || 'RM';

    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const W = 210, margin = 14, col = margin, lineH = 6;
    let y = margin;

    const t = (text: string, x: number, yp: number, opts: any = {}) => {
      doc.setFontSize(opts.size || 10);
      doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
      doc.setTextColor(opts.color || '#1e293b');
      doc.text(String(text ?? ''), x, yp, { maxWidth: opts.maxWidth });
    };

    t(cleanSettingText(settings?.shopName) || 'POS Suite 360', col, y, { size: 16, bold: true, color: '#04325E' }); y += 7;
    if (cleanSettingText(settings?.invoiceTitle)) { t(cleanSettingText(settings?.invoiceTitle), col, y, { size: 10, color: '#1A63A8' }); y += 5; }
    if (cleanSettingText(settings?.shopAddress)) { t(cleanSettingText(settings?.shopAddress), col, y, { size: 9, color: '#475569' }); y += 5; }
    const cityLine = [settings?.city, settings?.state, settings?.country].map(cleanSettingText).filter(Boolean).join(', ');
    if (cityLine) { t(cityLine, col, y, { size: 9, bold: true, color: '#475569' }); y += 5; }
    if (cleanSettingText(settings?.phone)) { t(`Tel: ${cleanSettingText(settings?.phone)}`, col, y, { size: 9, color: '#475569' }); y += 5; }
    if (cleanSettingText(settings?.email)) { t(`Email: ${cleanSettingText(settings?.email)}`, col, y, { size: 9, color: '#475569' }); y += 5; }
    if (cleanSettingText(settings?.gstin)) { t(`GSTIN: ${cleanSettingText(settings?.gstin)}`, col, y, { size: 9, color: '#475569' }); y += 5; }
    t('INVOICE', W - margin, margin + 4, { size: 20, bold: true, color: '#1A63A8' });
    doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor('#334155');
    doc.text(`Invoice No: #${invoiceNo}`, W - margin, margin + 11, { align: 'right' });
    doc.text(`Date: ${date}`, W - margin, margin + 17, { align: 'right' });
    y += 4; doc.setDrawColor('#e2e8f0'); doc.setLineWidth(0.3); doc.line(col, y, W - margin, y); y += 6;
    const customerStartY = y;
    t('BILLED TO', col, y, { size: 8, bold: true, color: '#64748b' }); y += 5;
    t(customerName, col, y, { size: 11, bold: true }); y += 5;
    if (sale.customer?.phone) { t(`Phone: ${sale.customer.phone}`, col, y, { size: 9, color: '#475569' }); y += 5; }
    if (sale.customer?.address) { t(sale.customer.address, col, y, { size: 9, color: '#475569', maxWidth: 80 }); y += 5; }
    let ry = customerStartY;
    t('PAYMENT MODE', W - margin - 60, ry, { size: 8, bold: true, color: '#64748b' }); ry += 5;
    t(sale.paymentMode?.name || 'Cash', W - margin - 60, ry, { size: 10, bold: true }); ry += 5;
    if (cleanSettingText(sale.user?.driverPhone)) { t(`Driver Phone: ${cleanSettingText(sale.user?.driverPhone)}`, W - margin - 60, ry, { size: 9, color: '#475569' }); ry += 5; }
    if (cleanSettingText(sale.user?.salesPersonPhone)) { t(`Sales Person Phone: ${cleanSettingText(sale.user?.salesPersonPhone)}`, W - margin - 60, ry, { size: 9, color: '#475569' }); ry += 5; }
    y = Math.max(y, ry) + 4; doc.line(col, y, W - margin, y); y += 6;
    doc.setFillColor('#2D6AA1'); doc.rect(col, y - 4, W - margin * 2, 8, 'F');
    doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor('#ffffff');
    doc.text('#', col + 2, y + 1); doc.text('Item', col + 10, y + 1);
    doc.text('Qty', col + 100, y + 1, { align: 'center' });
    doc.text('Rate', col + 130, y + 1, { align: 'right' });
    doc.text('Amount', W - margin, y + 1, { align: 'right' }); y += 8;
    items.forEach((item: any, idx: number) => {
      if (idx % 2 === 0) { doc.setFillColor('#f8fafc'); doc.rect(col, y - 4, W - margin * 2, lineH + 2, 'F'); }
      doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor('#1e293b');
      doc.text(String(idx + 1), col + 2, y);
      doc.setFont('helvetica', 'bold'); doc.text(item.product?.name || '', col + 10, y, { maxWidth: 80 });
      doc.setFont('helvetica', 'normal');
      doc.text(`${item.quantity} ${item.product?.unit?.shortCode || 'Nos'}`, col + 100, y, { align: 'center' });
      doc.text(Number(item.rate || 0).toFixed(2), col + 130, y, { align: 'right' });
      doc.setFont('helvetica', 'bold'); doc.text(Number(item.amount || 0).toFixed(2), W - margin, y, { align: 'right' });
      y += lineH + 2;
    });
    doc.setDrawColor('#e2e8f0'); doc.line(col, y, W - margin, y); y += 6;
    const tx = W - margin - 60;
    doc.setFontSize(10); doc.setFont('helvetica', 'normal'); doc.setTextColor('#334155');
    doc.text('Subtotal:', tx, y); doc.text(Number(sale.subtotal || 0).toFixed(2), W - margin, y, { align: 'right' }); y += lineH;
    if (Number(sale.discount) > 0) { doc.text('Discount:', tx, y); doc.text(Number(sale.discount).toFixed(2), W - margin, y, { align: 'right' }); y += lineH; }
    if (Number(sale.tax) > 0) { doc.text('Tax:', tx, y); doc.text(Number(sale.tax).toFixed(2), W - margin, y, { align: 'right' }); y += lineH; }
    doc.setFillColor('#F0F5FA'); doc.rect(tx - 4, y - 4, W - margin - tx + 4 + margin, 10, 'F');
    doc.setFontSize(12); doc.setFont('helvetica', 'bold'); doc.setTextColor('#04325E');
    doc.text('Total Due:', tx, y + 3); doc.text(`${currency} ${Number(grandTotal).toFixed(2)}`, W - margin, y + 3, { align: 'right' }); y += 16;
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor('#94a3b8');
    doc.text('Thank you for your business!', W / 2, y, { align: 'center' });

    const pdfBlob = doc.output('blob');
    const safeInvoiceNo = sanitizeFileNamePart(invoiceNo, 'invoice');
    try {
      await shareOrDownloadFile({
        blob: pdfBlob,
        fileName: `Invoice_${safeInvoiceNo}.pdf`,
        title: `Invoice ${invoiceNo}`,
        text: `Invoice #${invoiceNo} - ${currency} ${Number(grandTotal).toFixed(2)}`,
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Error sharing:', err);
        toast.error('Failed to share invoice');
      }
    } finally {
      setIsSharing(false);
    }
  };

  if (isLoading) {
    return createPortal(
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50">
        <div className="bg-white p-6 rounded-md shadow-lg font-bold text-[#1E3A8A]">Loading invoice details...</div>
      </div>,
      document.body
    );
  }

  if (!sale) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-2 sm:p-4">
      <div className="bg-white w-full max-w-5xl rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh] sm:max-h-[90vh]">
        
        {/* Header */}
        <div className="bg-[#1E3A8A] text-white p-3.5 sm:px-5 sm:py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center justify-between w-full sm:w-auto">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-extrabold text-base sm:text-lg leading-tight">Invoice #{sale.invoiceNo}</h2>
                <span className={`inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded text-[10px] ${
                  sale.paymentMode?.name?.toLowerCase() === 'credit'
                    ? 'bg-rose-500 text-white'
                    : 'bg-emerald-500 text-white'
                }`}>
                  {sale.paymentMode?.name?.toLowerCase() === 'credit' ? 'CREDIT' : <><CheckCircle2 size={11} /> PAID</>}
                </span>
              </div>
              <p className="text-xs text-blue-200 mt-0.5 font-medium">
                {sale.date ? new Date(sale.date).toISOString().split('T')[0] : ''}
              </p>
            </div>
            <button onClick={onClose} className="sm:hidden p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors" title="Close">
              <X size={18} />
            </button>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button 
              onClick={() => setIsPrintModalOpen(true)}
              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 active:scale-[0.98] px-3.5 py-2 rounded-lg font-bold text-xs transition-all shadow-sm"
            >
              <Printer size={14} /> <span>Print</span>
            </button>
            <button 
              onClick={handleShare}
              disabled={isSharing}
              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-70 px-3.5 py-2 rounded-lg font-bold text-xs transition-all shadow-sm"
            >
              {isSharing ? (
                <><Loader2 size={13} className="animate-spin" /> <span>Preparing...</span></>
              ) : (
                <><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg> <span>Share Invoice</span></>
              )}
            </button>
            <button onClick={onClose} className="hidden sm:flex hover:bg-white/10 p-1.5 rounded-lg transition-colors ml-1" title="Close"><X size={18} /></button>
          </div>
        </div>

        {/* Content */}
        <div className="p-3 sm:p-6 overflow-y-auto bg-[#F8FAFC] flex-1 min-h-0">
          <div className="flex gap-4 sm:gap-6 flex-col md:flex-row">
            
            {/* Left Column - Details */}
            <div className="flex-1 space-y-4 sm:space-y-6">
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="bg-[#1E293B] px-3.5 py-2 sm:px-4 sm:py-2.5 flex items-center gap-2 text-white">
                  <FileText size={15} />
                  <h3 className="font-bold text-xs sm:text-sm tracking-wide">INVOICE DETAILS</h3>
                </div>
                <div className="p-3.5 sm:p-5 flex flex-col sm:flex-row justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Bill To</p>
                    <p className="font-bold text-sm sm:text-base text-gray-800">{sale.customer?.name || 'Counter Sale'}</p>
                    <p className="text-xs text-gray-600 mt-0.5">{sale.customer?.phone || 'No phone number'}</p>
                    {sale.customer?.address && <p className="text-xs text-gray-500 mt-1 max-w-[280px]">{sale.customer.address}</p>}
                  </div>
                  <div className="text-left sm:text-right pt-2 sm:pt-0 border-t sm:border-t-0 border-gray-100">
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Payment Details</p>
                    <p className={`font-bold text-xs inline-block px-2.5 py-0.5 rounded ${
                      sale.paymentMode?.name?.toLowerCase() === 'credit'
                        ? 'bg-rose-500 text-white'
                        : 'bg-emerald-600 text-white'
                    }`}>
                      {sale.paymentMode?.name?.toUpperCase() || 'CASH'}
                    </p>
                    <p className="text-xs text-gray-600 mt-1">Status: <span className="font-semibold">{sale.paymentMode?.name?.toLowerCase() === 'credit' ? 'Credit' : 'Paid'}</span></p>
                    {cleanSettingText(sale.user?.driverPhone) && (
                      <p className="text-xs text-gray-600 mt-1">
                        Driver Phone: <span className="font-semibold text-gray-800">{cleanSettingText(sale.user?.driverPhone)}</span>
                      </p>
                    )}
                    {cleanSettingText(sale.user?.salesPersonPhone) && (
                      <p className="text-xs text-gray-600 mt-0.5">
                        Sales Person Phone: <span className="font-semibold text-gray-800">{cleanSettingText(sale.user?.salesPersonPhone)}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="bg-[#F8FAFC] px-3.5 py-2 sm:px-4 sm:py-2.5 border-b border-gray-200 flex items-center justify-between">
                  <h3 className="font-bold text-xs sm:text-sm text-gray-800">ITEMIZED BILLING</h3>
                  <span className="text-[11px] text-gray-500 font-semibold">{sale.items?.length || 0} items</span>
                </div>

                {/* Mobile Item Cards (< sm) */}
                <div className="sm:hidden p-3 divide-y divide-gray-100 space-y-2.5">
                  {sale.items?.map((item: any, idx: number) => {
                    const displayName = item.isService 
                      ? (item.itemName || item.serviceItem?.name || 'Service Item')
                      : (item.product?.name || `Product #${item.productId}`);
                    return (
                      <div key={idx} className="bg-slate-50/70 rounded-xl p-3 border border-slate-200/70 pt-2.5">
                        <div className="flex justify-between items-start gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-gray-800 text-xs sm:text-sm leading-snug line-clamp-2">{displayName}</p>
                            <p className="text-[11px] text-gray-400 mt-0.5 font-medium">
                              {!item.isService && item.product?.code ? `Code: ${item.product.code}` : ''}
                              {!item.isService && item.product?.hsnCode ? ` · HSN: ${item.product.hsnCode}` : ''}
                            </p>
                          </div>
                          <p className="font-black text-gray-900 text-sm shrink-0">{formatCurrency(item.amount)}</p>
                        </div>
                        <div className="flex items-center justify-between text-xs text-gray-600 mt-2 pt-2 border-t border-slate-200/50">
                          <span>
                            Qty: <strong className="text-gray-800">{item.quantity} {item.isService ? 'Svc' : (item.product?.unit?.shortCode || item.product?.unit?.name || 'Nos')}</strong>
                            {Number(item.freeQuantity) > 0 && (
                              <span className="ml-1.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">+{Number(item.freeQuantity)} Free</span>
                            )}
                          </span>
                          <span>Rate: <strong className="text-gray-800">{formatCurrency(item.rate)}</strong></span>
                          {Number(item.discount) > 0 && <span className="text-red-500 font-bold">Disc: -{formatCurrency(item.discount)}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (sm and above) */}
                <div className="hidden sm:block overflow-x-auto p-4">
                  <table className="w-full text-left text-[13px] whitespace-nowrap">
                    <thead>
                      <tr className="border-b-2 border-gray-200 text-gray-500">
                        <th className="py-2 px-2 font-bold">Code</th>
                        <th className="py-2 px-2 font-bold">Product</th>
                        <th className="py-2 px-2 font-bold text-right">Qty</th>
                        <th className="py-2 px-2 font-bold text-center">Unit</th>
                        <th className="py-2 px-2 font-bold text-right">Rate</th>
                        <th className="py-2 px-2 font-bold text-right">Discount</th>
                        <th className="py-2 px-2 font-bold text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sale.items?.map((item: any, idx: number) => {
                        const displayName = item.isService 
                          ? (item.itemName || item.serviceItem?.name || '')
                          : (item.product?.name || '');
                        return (
                        <tr key={idx} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                          <td className="py-3 px-2 font-medium text-gray-600">{!item.isService ? (item.product?.code || '-') : '-'}</td>
                          <td className="py-3 px-2">
                            <span className="font-bold text-gray-800">{displayName}</span>
                            {!item.isService && item.product?.hsnCode && <span className="block text-[11px] text-gray-400">HSN: {item.product.hsnCode}</span>}
                          </td>
                          <td className="py-3 px-2 text-right">
                            {item.quantity}
                            {Number(item.freeQuantity) > 0 && (
                              <span className="ml-1.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">+{Number(item.freeQuantity)} Free</span>
                            )}
                          </td>
                          <td className="py-3 px-2 text-center text-gray-500">{item.isService ? 'Svc' : (item.product?.unit?.name || 'Nos')}</td>
                          <td className="py-3 px-2 text-right font-medium">{formatCurrency(item.rate)}</td>
                          <td className="py-3 px-2 text-right text-red-500">{item.discount > 0 ? formatCurrency(item.discount) : '-'}</td>
                          <td className="py-3 px-2 text-right font-bold text-gray-900">{formatCurrency(item.amount)}</td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Right Column - Summary */}
            <div className="w-full md:w-[320px] shrink-0">
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="bg-[#F8FAFC] px-3.5 py-2 sm:px-4 sm:py-2.5 border-b border-gray-200">
                  <h3 className="font-bold text-xs sm:text-sm text-gray-800">SUMMARY</h3>
                </div>
                <div className="p-3.5 sm:p-4 space-y-2.5 sm:space-y-3 text-xs sm:text-sm">
                  <div className="flex justify-between items-center text-gray-600">
                    <span>Subtotal</span>
                    <span className="font-bold">{formatCurrency(sale.subtotal)}</span>
                  </div>
                  <div className="flex justify-between items-center text-red-500 border-b border-gray-100 pb-2.5 sm:pb-3">
                    <span>Discount</span>
                    <span className="font-bold">- {formatCurrency(sale.discount)}</span>
                  </div>
                  {settings?.enableTax && (
                    (() => {
                      if (Number(sale.tax) === 0) return null;
                      const storeState = (settings.state || '').trim().toLowerCase();
                      const custState = (sale.customer?.state || '').trim().toLowerCase();
                      if (storeState && custState && storeState === custState) {
                        const splitTax = Number(sale.tax) / 2;
                        return (
                          <>
                            <div className="flex justify-between items-center text-gray-600">
                              <span>CGST</span>
                              <span className="font-bold">{formatCurrency(splitTax)}</span>
                            </div>
                            <div className="flex justify-between items-center text-gray-600">
                              <span>SGST</span>
                              <span className="font-bold">{formatCurrency(splitTax)}</span>
                            </div>
                          </>
                        );
                      } else {
                        return (
                          <div className="flex justify-between items-center text-gray-600">
                            <span>IGST</span>
                            <span className="font-bold">{formatCurrency(sale.tax)}</span>
                          </div>
                        );
                      }
                    })()
                  )}
                  <div className="flex justify-between items-center pt-2">
                    <span className="text-sm sm:text-[16px] font-black text-gray-900">GRAND TOTAL</span>
                    <span className="text-lg sm:text-[20px] font-black text-[#2563EB]">{formatCurrency(sale.grandTotal)}</span>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>

        {/* Footer */}
        <div className="bg-gray-100 border-t border-gray-200 px-3 sm:px-5 py-2.5 sm:py-3 flex justify-end rounded-b-xl shrink-0">
          <button onClick={onClose} className="w-full sm:w-auto bg-gray-700 hover:bg-gray-800 text-white px-5 py-2.5 rounded-lg text-xs sm:text-sm font-bold transition-colors shadow-sm">
            Close Window
          </button>
        </div>
      </div>

      <InvoicePrintModal 
        isOpen={isPrintModalOpen} 
        onClose={() => setIsPrintModalOpen(false)} 
        sale={sale} 
      />
    </div>,
    document.body
  );
}
