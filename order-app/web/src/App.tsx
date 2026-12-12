import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Search,
  ShoppingCart,
  User,
  ChevronRight,
  Plus,
  Minus,
  MinusCircle,
  LogOut,
  RefreshCw,
  CheckCircle2,
  ClipboardList,
  PlusCircle,
  X,
  Banknote,
  CreditCard,
  FileText,
  Receipt,
  BarChart3,
  Download,
  Share2,
  UserPlus,
  Loader2,
  Pencil,
} from 'lucide-react';
import {
  apiRequest,
  getToken,
  getSavedUser,
  clearSession,
  hasOrderAppPerm,
} from './api';
import { LoginScreen } from './components/LoginScreen';
import { CustomerPickerModal } from './components/CustomerPickerModal';
import { SavedOrdersTab } from './components/SavedOrdersTab';
import { StockReportTab } from './components/StockReportTab';
import { downloadOrderCopyPdf, shareOrderCopyPdf } from './utils/pdf';

interface CartItem {
  productId: number;
  name: string;
  code: string;
  unit: string;
  stock: number;
  taxPercent: number;
  rate: number;
  quantity: number;
  freeQuantity: number;
}

export default function App() {
  const [user, setUser] = useState<any>(() => (getToken() ? getSavedUser() : null));
  const [sessionNotice, setSessionNotice] = useState('');
  const [activeTab, setActiveTab] = useState<'entry' | 'orders' | 'report'>('entry');

  const canCreateCustomer = hasOrderAppPerm(user, 'order_app_customer_create');
  const canViewOrders = hasOrderAppPerm(user, 'order_app_orders');
  const canEditOrders = hasOrderAppPerm(user, 'order_app_edit');
  const canViewStockReport = hasOrderAppPerm(user, 'order_app_stock_report');

  // Master data
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [paymentModes, setPaymentModes] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [customerRates, setCustomerRates] = useState<any[]>([]);
  const [savedOrders, setSavedOrders] = useState<any[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [stockNotice, setStockNotice] = useState('');

  // Order Entry / Edit State
  const [editingOrder, setEditingOrder] = useState<any>(null);
  const [wasEditedSuccess, setWasEditedSuccess] = useState(false);
  const skipNextRateRecalcRef = useRef(false);
  const [customerId, setCustomerId] = useState<number>(0);
  const [paymentChoice, setPaymentChoice] = useState<'Cash' | 'Credit'>('Cash');
  const [orderType, setOrderType] = useState<'SALE' | 'ESTIMATION'>('ESTIMATION');
  const [productSearch, setProductSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [notes, setNotes] = useState('');

  // Modals
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [customerPickerMode, setCustomerPickerMode] = useState<'select' | 'create'>('select');
  const [showReviewSheet, setShowReviewSheet] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [savedSuccessOrder, setSavedSuccessOrder] = useState<any>(null);
  const [busySuccessPdf, setBusySuccessPdf] = useState<'save' | 'share' | null>(null);
  const [successPdfError, setSuccessPdfError] = useState('');

  const handleSuccessPdfAction = async (mode: 'save' | 'share') => {
    if (!savedSuccessOrder || busySuccessPdf) return;
    setBusySuccessPdf(mode);
    setSuccessPdfError('');
    try {
      if (mode === 'share') {
        await shareOrderCopyPdf(savedSuccessOrder, settings);
      } else {
        await downloadOrderCopyPdf(savedSuccessOrder, settings);
      }
    } catch (err: any) {
      setSuccessPdfError(err?.message || 'Unable to generate PDF. Please try again.');
    } finally {
      setBusySuccessPdf(null);
    }
  };

  const handleSessionExpired = useCallback(() => {
    clearSession();
    setSessionNotice('Your login session expired or server connection reset. Please sign in again.');
    setUser(null);
  }, []);

  const loadMasters = useCallback(async () => {
    setLoadingMasters(true);
    setGlobalError('');
    try {
      const [custRes, prodRes, modeRes, settRes] = await Promise.all([
        apiRequest<any[]>('/customers'),
        apiRequest<any[]>('/products'),
        apiRequest<any[]>('/payment-modes'),
        apiRequest<any>('/settings').catch(() => null),
      ]);
      setCustomers(Array.isArray(custRes) ? custRes : []);
      setProducts(Array.isArray(prodRes) ? prodRes : []);
      setPaymentModes(Array.isArray(modeRes) ? modeRes : []);
      setSettings(settRes);
    } catch (err: any) {
      if (err?.message === 'SESSION_EXPIRED') {
        handleSessionExpired();
      } else {
        setGlobalError(err?.message || 'Failed to sync masters from server.');
      }
    } finally {
      setLoadingMasters(false);
    }
  }, [handleSessionExpired]);

  const loadOrders = useCallback(async () => {
    if (!user) return;
    setLoadingOrders(true);
    try {
      const qs = user?.id > 0 ? `?userId=${encodeURIComponent(String(user.id))}` : '';
      const data = await apiRequest<any[]>(`/orders${qs}`);
      const list = Array.isArray(data) ? data : [];
      const scoped =
        user?.id > 0 ? list.filter((o) => Number(o.userId) === Number(user.id)) : list;
      setSavedOrders(scoped);
    } catch (err: any) {
      if (err?.message === 'SESSION_EXPIRED') {
        handleSessionExpired();
      }
    } finally {
      setLoadingOrders(false);
    }
  }, [user, handleSessionExpired]);

  useEffect(() => {
    if (user) {
      if (!hasOrderAppPerm(user, 'order_app_access')) {
        clearSession();
        const roleLabel = user?.role?.name || 'Assigned Role';
        setSessionNotice(
          `Access Denied: Role "${roleLabel}" does not have permission for the Order Taking App. Ask Admin to enable "Order Taking App Login & Entry" in Menu Permissions.`,
        );
        setUser(null);
        return;
      }
      loadMasters();
      loadOrders();
    }
  }, [user, loadMasters, loadOrders]);

  // Customer-wise fixed rates lookup when enabled
  const isCustomerWiseRateEnabled = !!(
    settings?.enableCustomerWiseRate || settings?.enableCustomerRates
  );

  useEffect(() => {
    if (!user || !(customerId > 0) || !isCustomerWiseRateEnabled) {
      setCustomerRates([]);
      return;
    }
    apiRequest<any[]>(`/customers/${customerId}/rates`)
      .then((data) => setCustomerRates(Array.isArray(data) ? data : []))
      .catch(() => setCustomerRates([]));
  }, [user, customerId, isCustomerWiseRateEnabled]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => Number(c.id) === Number(customerId)) || null,
    [customers, customerId],
  );

  const resolveProductRate = useCallback(
    (product: any): number => {
      if (!product) return 0;
      let rate = Number(product.sellingRate) || 0;
      if (isCustomerWiseRateEnabled && customerId > 0) {
        const fixed = customerRates.find((r) => Number(r.productId) === Number(product.id));
        if (fixed && Number(fixed.rate) > 0) return Number(fixed.rate);
        const embedded = selectedCustomer?.productRates?.find(
          (r: any) => Number(r.productId) === Number(product.id),
        );
        if (embedded && Number(embedded.rate) > 0) return Number(embedded.rate);
      }
      return rate;
    },
    [isCustomerWiseRateEnabled, customerId, customerRates, selectedCustomer],
  );

  // Recalculate cart rates cleanly when customer changes (preserving edited order rates on initial load)
  useEffect(() => {
    if (cart.length === 0 || products.length === 0) return;
    if (skipNextRateRecalcRef.current) {
      skipNextRateRecalcRef.current = false;
      return;
    }
    setCart((prev) =>
      prev.map((item) => {
        const prod = products.find((p) => Number(p.id) === Number(item.productId));
        if (!prod) return item;
        return { ...item, rate: resolveProductRate(prod) };
      }),
    );
  }, [customerId, customerRates, products.length, resolveProductRate]);

  // Reserved stock already held by the Pending order currently being edited
  const reservedQtyByProduct = useMemo(() => {
    const map = new Map<number, number>();
    if (!editingOrder || !editingOrder.stockDeducted) return map;
    for (const item of editingOrder.items || []) {
      const pid = Number(item.productId);
      const qty = (Number(item.quantity) || 0) + (Number(item.freeQuantity) || 0);
      map.set(pid, Number(((map.get(pid) || 0) + qty).toFixed(2)));
    }
    return map;
  }, [editingOrder]);

  const getEffectiveStock = useCallback(
    (product: any): number => {
      const baseStock = Number(product?.currentStock || 0);
      const reserved = reservedQtyByProduct.get(Number(product?.id)) || 0;
      return Number((baseStock + reserved).toFixed(2));
    },
    [reservedQtyByProduct],
  );

  const handleStartEditOrder = useCallback(
    (order: any) => {
      if (!order || order.status === 'Converted' || order.status === 'Cancelled') return;
      skipNextRateRecalcRef.current = true;
      setEditingOrder(order);
      setCustomerId(Number(order.customerId) || 0);
      const modeName = String(order.paymentMode?.name || '').toLowerCase();
      setPaymentChoice(modeName.includes('credit') ? 'Credit' : 'Cash');
      setOrderType(order.orderType === 'ESTIMATION' ? 'ESTIMATION' : 'SALE');
      setNotes(order.notes || '');
      setProductSearch('');
      setSubmitError('');

      const orderReservedMap = new Map<number, number>();
      if (order.stockDeducted) {
        for (const it of order.items || []) {
          const pid = Number(it.productId);
          const q = (Number(it.quantity) || 0) + (Number(it.freeQuantity) || 0);
          orderReservedMap.set(pid, Number(((orderReservedMap.get(pid) || 0) + q).toFixed(2)));
        }
      }

      const loadedCart: CartItem[] = (order.items || []).map((it: any) => {
        const pid = Number(it.productId);
        const masterProd = products.find((p) => Number(p.id) === pid) || it.product;
        const baseStock = Number(masterProd?.currentStock ?? it.product?.currentStock ?? 0);
        const effStock = Number((baseStock + (orderReservedMap.get(pid) || 0)).toFixed(2));
        return {
          productId: pid,
          name: masterProd?.name || it.product?.name || `Product #${pid}`,
          code: masterProd?.code || it.product?.code || '',
          unit:
            masterProd?.unit?.shortCode ||
            masterProd?.unit?.name ||
            it.product?.unit?.shortCode ||
            it.product?.unit?.name ||
            'Nos',
          stock: effStock,
          taxPercent: Number(masterProd?.taxPercent ?? 0),
          rate: Number(it.rate || masterProd?.sellingRate || 0),
          quantity: Number(it.quantity || 0),
          freeQuantity: Number(it.freeQuantity || 0),
        };
      });

      setCart(loadedCart);
      setActiveTab('entry');
    },
    [products],
  );

  const handleCancelEditOrder = useCallback(() => {
    skipNextRateRecalcRef.current = false;
    setEditingOrder(null);
    setCart([]);
    setNotes('');
    setCustomerId(0);
    setOrderType('ESTIMATION');
    setSubmitError('');
    setShowReviewSheet(false);
  }, []);

  // Match paymentModeId from paymentModes master for Cash or Credit
  const matchedPaymentModeId = useMemo(() => {
    const target = paymentChoice.toLowerCase();
    const exact = paymentModes.find((m) => m.name?.toLowerCase() === target);
    if (exact) return Number(exact.id);
    const partial = paymentModes.find((m) => m.name?.toLowerCase().includes(target));
    return partial ? Number(partial.id) : 0;
  }, [paymentModes, paymentChoice]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name?.toLowerCase().includes(q) ||
        p.code?.toLowerCase().includes(q),
    );
  }, [products, productSearch]);

  const triggerStockNotice = useCallback((msg: string) => {
    setStockNotice(msg);
  }, []);

  useEffect(() => {
    if (!stockNotice) return;
    const timer = setTimeout(() => setStockNotice(''), 3000);
    return () => clearTimeout(timer);
  }, [stockNotice]);

  const enforceStockLimit = orderType === 'SALE';

  const addToCart = (product: any) => {
    const prodId = Number(product.id);
    const stock = getEffectiveStock(product);
    const unit = product.unit?.shortCode || product.unit?.name || 'Nos';

    if (enforceStockLimit && stock <= 0) {
      triggerStockNotice(`${product.name} is out of stock (0 available).`);
      return;
    }

    const rate = resolveProductRate(product);
    const existing = cart.find((i) => i.productId === prodId);
    if (existing) {
      if (enforceStockLimit) {
        const maxQty = Math.max(0, Number((stock - existing.freeQuantity).toFixed(2)));
        if (existing.quantity >= maxQty) {
          triggerStockNotice(`Only ${stock} ${unit} available in stock for ${product.name}.`);
          return;
        }
        const nextQty = Math.min(maxQty, Number((existing.quantity + 1).toFixed(2)));
        setCart((prev) =>
          prev.map((i) => (i.productId === prodId ? { ...i, stock, quantity: nextQty } : i)),
        );
      } else {
        const nextQty = Number((existing.quantity + 1).toFixed(2));
        setCart((prev) =>
          prev.map((i) => (i.productId === prodId ? { ...i, stock, quantity: nextQty } : i)),
        );
      }
      return;
    }

    const initialQty = enforceStockLimit && stock < 1 ? Number(stock.toFixed(2)) : 1;
    setCart((prev) => [
      ...prev,
      {
        productId: prodId,
        name: product.name,
        code: product.code || '',
        unit,
        stock,
        taxPercent: Number(product.taxPercent || 0),
        rate,
        quantity: initialQty,
        freeQuantity: 0,
      },
    ]);
  };

  const updateCartQty = (productId: number, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    const existing = cart.find((i) => i.productId === productId);
    if (!existing) return;
    let nextQty = Number(qty.toFixed(2));
    if (enforceStockLimit) {
      const maxQty = Math.max(0, Number((existing.stock - existing.freeQuantity).toFixed(2)));
      if (nextQty > maxQty) {
        nextQty = maxQty;
        triggerStockNotice(`Only ${existing.stock} ${existing.unit} available in stock for ${existing.name}.`);
      }
    }
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) => (i.productId === productId ? { ...i, quantity: nextQty } : i)),
    );
  };

  const updateCartField = (
    productId: number,
    field: 'quantity' | 'freeQuantity' | 'rate',
    value: number,
  ) => {
    const cleanVal = Math.max(0, isNaN(value) ? 0 : value);
    const existing = cart.find((i) => i.productId === productId);
    if (!existing) return;

    let finalVal = cleanVal;
    if (enforceStockLimit) {
      if (field === 'quantity') {
        const maxQty = Math.max(0, Number((existing.stock - existing.freeQuantity).toFixed(2)));
        if (finalVal > maxQty) {
          finalVal = maxQty;
          triggerStockNotice(`Only ${existing.stock} ${existing.unit} available in stock for ${existing.name}.`);
        }
      } else if (field === 'freeQuantity') {
        const maxFree = Math.max(0, Number((existing.stock - existing.quantity).toFixed(2)));
        if (finalVal > maxFree) {
          finalVal = maxFree;
          triggerStockNotice(`Total Qty + Free Qty cannot exceed ${existing.stock} ${existing.unit} for ${existing.name}.`);
        }
      }
    }

    setCart((prev) =>
      prev.map((i) =>
        i.productId === productId ? { ...i, [field]: finalVal } : i,
      ),
    );
  };

  // Compute totals (respecting enableTax for Sales and estimationShowGst for Estimations)
  const applyGst =
    orderType === 'SALE'
      ? !!settings?.enableTax
      : !!settings?.estimationShowGst;

  const isInclusiveTax = orderType === 'SALE' && settings?.taxType === 'inclusive';

  const summary = useMemo(() => {
    let subtotal = 0;
    let tax = 0;

    const lineItems = cart.map((item) => {
      const lineGross = item.quantity * item.rate;
      let lineSub = lineGross;
      let lineTax = 0;

      if (applyGst && item.taxPercent > 0) {
        if (isInclusiveTax) {
          lineTax = lineGross - lineGross / (1 + item.taxPercent / 100);
          lineSub = lineGross - lineTax;
        } else {
          lineTax = (lineGross * item.taxPercent) / 100;
        }
      }

      const lineAmount = Number((lineSub + lineTax).toFixed(2));
      subtotal += lineSub;
      tax += lineTax;

      return {
        ...item,
        lineSub: Number(lineSub.toFixed(2)),
        lineTax: Number(lineTax.toFixed(2)),
        lineAmount,
      };
    });

    const grandTotal = Number((subtotal + tax).toFixed(2));
    return {
      lineItems,
      subtotal: Number(subtotal.toFixed(2)),
      tax: Number(tax.toFixed(2)),
      grandTotal,
    };
  }, [cart, applyGst, isInclusiveTax]);

  const handleSaveOrder = async () => {
    setSubmitError('');

    if (paymentChoice === 'Credit' && !(customerId > 0)) {
      setSubmitError('Please select a Customer for a Credit order.');
      return;
    }

    const validLines = summary.lineItems.filter((i) => i.quantity > 0);
    if (validLines.length === 0) {
      setSubmitError('Add at least one product with quantity greater than 0.');
      return;
    }

    if (enforceStockLimit) {
      const overStockItem = validLines.find(
        (i) => i.stock <= 0 || Number((i.quantity + i.freeQuantity).toFixed(2)) > i.stock,
      );
      if (overStockItem) {
        setSubmitError(
          `${overStockItem.name} exceeds available stock (${overStockItem.stock} ${overStockItem.unit}).`,
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload = {
        date: new Date().toISOString(),
        customerId: customerId || 0,
        paymentModeId: matchedPaymentModeId || undefined,
        paymentType: paymentChoice,
        orderType,
        subtotal: summary.subtotal,
        discount: 0,
        tax: summary.tax,
        grandTotal: summary.grandTotal,
        notes: notes.trim() || undefined,
        items: validLines.map((i) => ({
          productId: i.productId,
          quantity: Number(i.quantity),
          freeQuantity: Number(i.freeQuantity) || 0,
          rate: Number(i.rate),
          discount: 0,
          tax: Number(i.lineTax) || 0,
          amount: Number(i.lineAmount),
        })),
      };

      const endpoint = editingOrder ? `/orders/${editingOrder.id}` : '/orders';
      const method = editingOrder ? 'PATCH' : 'POST';
      const savedOrder = await apiRequest(endpoint, {
        method,
        body: JSON.stringify(payload),
      });

      const editedMode = !!editingOrder;
      setShowReviewSheet(false);
      setEditingOrder(null);
      setWasEditedSuccess(editedMode);
      setSavedSuccessOrder(savedOrder);
      setOrderType('ESTIMATION');
      setCart([]);
      setNotes('');
      loadOrders();
      loadMasters();
    } catch (err: any) {
      if (err?.message === 'SESSION_EXPIRED') {
        handleSessionExpired();
      } else {
        setSubmitError(err?.message || 'Failed to save order. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <LoginScreen
        sessionMessage={sessionNotice}
        onLoginSuccess={(u) => {
          setSessionNotice('');
          setActiveTab('entry');
          setUser(u);
        }}
      />
    );
  }

  return (
    <div className="h-[100dvh] w-full max-w-md md:max-w-2xl mx-auto md:shadow-2xl md:border-x md:border-slate-200 flex flex-col bg-[#F3F5F9] overflow-hidden">
      {/* Top App Bar */}
      <header className="bg-gradient-to-r from-[#1B2358] to-[#26327C] text-white px-4 py-2.5 flex items-center justify-between shadow-md shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {settings?.logoImage ? (
            <img
              src={settings.logoImage}
              alt={settings?.shopName || 'Sri Sai Sweets & Snacks'}
              className="h-9 w-auto object-contain shrink-0 drop-shadow-sm select-none rounded-lg"
            />
          ) : (
            <div className="w-9 h-9 bg-white rounded-xl flex items-center justify-center shadow-md shrink-0 select-none">
              <span className="text-[#2563EB] font-extrabold text-sm tracking-tighter leading-none">
                P<span className="text-amber-500">O</span>S
              </span>
            </div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-black tracking-wide leading-tight truncate uppercase">
              {settings?.shopName || 'SRI SAI SWEETS & SNACKS'}
            </div>
            <div className="text-[11px] text-indigo-200 font-medium truncate">
              Hi, {user?.name || user?.username || 'User'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              loadMasters();
              loadOrders();
            }}
            className="p-2 rounded-xl bg-white/10 active:bg-white/20"
            title="Sync data"
          >
            <RefreshCw size={16} className={loadingMasters ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={() => {
              clearSession();
              setUser(null);
            }}
            className="p-2 rounded-xl bg-white/10 active:bg-rose-500/40"
            title="Logout"
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>

      {/* Main Content */}
      {activeTab === 'entry' ? (
        <div className="flex-1 flex flex-col overflow-hidden relative">
          {/* Customer + Payment + Type Strip */}
          <div className="bg-white border-b border-slate-200 px-3.5 py-3 space-y-2.5 shrink-0 shadow-sm">
            {editingOrder && (
              <div className="bg-amber-50 border border-amber-300 text-amber-900 px-3 py-2 rounded-xl flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold flex items-center gap-1.5 min-w-0 truncate">
                  <Pencil size={13} className="text-amber-700 shrink-0" />
                  <span className="truncate">Editing {editingOrder.orderNo}</span>
                </div>
                <button
                  type="button"
                  onClick={handleCancelEditOrder}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-800 text-[11px] font-bold shrink-0 active:scale-95"
                >
                  Cancel Edit
                </button>
              </div>
            )}
            {globalError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold px-3 py-2 rounded-xl flex justify-between items-center">
                <span>{globalError}</span>
                <button type="button" onClick={loadMasters} className="underline font-bold ml-2">
                  Retry
                </button>
              </div>
            )}

            {stockNotice && (
              <div className="bg-red-50 border border-red-300 text-red-700 text-xs font-bold px-3 py-2 rounded-xl flex justify-between items-center">
                <span>{stockNotice}</span>
                <button type="button" onClick={() => setStockNotice('')} className="ml-2 text-red-500">
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Unified Customer Selector + Quick Add New */}
            <div className="flex items-stretch bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  setCustomerPickerMode('select');
                  setShowCustomerPicker(true);
                }}
                className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2.5 text-left active:bg-slate-100 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-indigo-100 text-[#1B2358] flex items-center justify-center shrink-0">
                    <User size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 leading-tight">
                      Customer Master
                    </div>
                    <div className="text-[13px] sm:text-sm font-extrabold text-slate-900 truncate">
                      {selectedCustomer
                        ? selectedCustomer.name
                        : paymentChoice === 'Cash'
                        ? 'Walk-in / Cash Customer'
                        : 'Tap to Select Customer *'}
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} className="text-slate-400 shrink-0" />
              </button>

              {canCreateCustomer && (
                <>
                  <div className="w-px bg-slate-200 my-2 shrink-0" />

                  <button
                    type="button"
                    onClick={() => {
                      setCustomerPickerMode('create');
                      setShowCustomerPicker(true);
                    }}
                    className="px-3 sm:px-3.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-xs whitespace-nowrap flex items-center justify-center gap-1 shrink-0 active:bg-emerald-200 transition-colors"
                    title="Add New Customer"
                  >
                    <UserPlus size={14} className="shrink-0" />
                    <span>New</span>
                  </button>
                </>
              )}
            </div>

            {/* Cash/Credit + Sales/Estimation Switches */}
            <div className="grid grid-cols-2 gap-2">
              {/* Cash / Credit */}
              <div className="bg-slate-100 p-1 rounded-xl grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => setPaymentChoice('Cash')}
                  className={`py-2 px-1 rounded-lg text-[11px] min-[375px]:text-xs font-extrabold whitespace-nowrap flex items-center justify-center gap-1 transition-all ${
                    paymentChoice === 'Cash'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  <Banknote size={13} className="shrink-0" /> Cash
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentChoice('Credit')}
                  className={`py-2 px-1 rounded-lg text-[11px] min-[375px]:text-xs font-extrabold whitespace-nowrap flex items-center justify-center gap-1 transition-all ${
                    paymentChoice === 'Credit'
                      ? 'bg-purple-600 text-white shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  <CreditCard size={13} className="shrink-0" /> Credit
                </button>
              </div>

              {/* Sales / Estimation */}
              <div className="bg-slate-100 p-1 rounded-xl grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => setOrderType('SALE')}
                  className={`py-2 px-1 rounded-lg text-[11px] min-[375px]:text-xs font-extrabold whitespace-nowrap flex items-center justify-center gap-1 transition-all ${
                    orderType === 'SALE'
                      ? 'bg-[#1B2358] text-white shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  <Receipt size={13} className="shrink-0" /> Sales
                </button>
                <button
                  type="button"
                  onClick={() => setOrderType('ESTIMATION')}
                  className={`py-2 px-1 rounded-lg text-[11px] min-[375px]:text-xs font-extrabold whitespace-nowrap flex items-center justify-center gap-1 transition-all ${
                    orderType === 'ESTIMATION'
                      ? 'bg-amber-500 text-white shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  <FileText size={13} className="shrink-0" /> Est.
                </button>
              </div>
            </div>

            {/* Product Search */}
            <div className="relative">
              <Search size={16} className="text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Search product name or code..."
                className="w-full pl-10 pr-8 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:border-[#1B2358] focus:bg-white"
              />
              {productSearch && (
                <button
                  type="button"
                  onClick={() => setProductSearch('')}
                  className="p-1.5 text-slate-400 absolute right-1.5 top-1/2 -translate-y-1/2"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          {/* Product List */}
          <div className="flex-1 overflow-y-auto px-3 py-2.5 pb-4">
            {loadingMasters && products.length === 0 ? (
              <div className="py-14 text-center text-sm text-slate-400 font-semibold">
                Loading products...
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="py-14 text-center text-sm text-slate-400 font-semibold">
                No products match your search.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {filteredProducts.map((product) => {
                const prodId = Number(product.id);
                const cartItem = cart.find((i) => i.productId === prodId);
                const rate = resolveProductRate(product);
                const stock = getEffectiveStock(product);
                const isOutOfStock = stock <= 0;
                const blockOutOfStock = enforceStockLimit && isOutOfStock;
                const unit = product.unit?.shortCode || product.unit?.name || 'Nos';
                const atMaxStock =
                  enforceStockLimit && cartItem
                    ? Number((cartItem.quantity + cartItem.freeQuantity).toFixed(2)) >= stock
                    : false;

                return (
                  <div
                    key={prodId}
                    className={`bg-white rounded-2xl p-3.5 border shadow-sm transition-all flex items-center justify-between gap-3 ${
                      cartItem
                        ? 'border-[#1B2358]/50 ring-1 ring-[#1B2358]/20'
                        : 'border-slate-200/80'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-extrabold text-sm text-slate-900 truncate">
                        {product.name}
                      </div>
                      <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                        {product.code || `#${prodId}`} • {unit}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            isOutOfStock
                              ? 'bg-red-100 text-red-700 border-red-300'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {isOutOfStock ? 'Stock: 0 • Out of Stock' : `Stock: ${stock}`}
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex flex-col items-end gap-2">
                      <div className="text-sm font-black text-emerald-600">
                        ₹ {rate.toFixed(2)}
                      </div>

                      {blockOutOfStock ? (
                        <button
                          type="button"
                          disabled
                          className="bg-slate-100 text-slate-500 border border-slate-200 px-3 py-1.5 rounded-xl text-[11px] font-bold cursor-not-allowed"
                        >
                          Out of Stock
                        </button>
                      ) : !cartItem ? (
                        <button
                          type="button"
                          onClick={() => addToCart(product)}
                          className="bg-[#1B2358] active:scale-95 text-white px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 shadow-sm"
                        >
                          <Plus size={14} /> Add
                        </button>
                      ) : (
                        <div className="flex items-center gap-1 bg-indigo-50 border border-indigo-200 rounded-xl p-1">
                          <button
                            type="button"
                            onClick={() =>
                              updateCartQty(prodId, Number((cartItem.quantity - 1).toFixed(2)))
                            }
                            className="w-7 h-7 rounded-lg bg-white text-[#1B2358] flex items-center justify-center shadow-sm active:scale-90"
                          >
                            <Minus size={14} />
                          </button>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max={enforceStockLimit ? Math.max(0, stock - cartItem.freeQuantity) : undefined}
                            placeholder="0"
                            value={cartItem.quantity === 0 ? '' : cartItem.quantity}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              updateCartField(prodId, 'quantity', isNaN(val) ? 0 : val);
                            }}
                            className="w-12 text-center bg-transparent text-xs font-extrabold text-[#1B2358] placeholder:text-slate-400 placeholder:font-normal focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateCartQty(prodId, Number((cartItem.quantity + 1).toFixed(2)))
                            }
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shadow-sm transition-all ${
                              atMaxStock
                                ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                                : 'bg-[#1B2358] text-white active:scale-90'
                            }`}
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
                })}
              </div>
            )}
          </div>

          {/* Docked Checkout Bar */}
          {cart.length > 0 && (
            <div className="shrink-0 px-3 py-2 bg-[#F3F5F9] border-t border-slate-200/80 z-20">
              <div className="bg-gradient-to-r from-[#1B2358] to-[#26327C] text-white rounded-2xl px-3.5 py-2.5 shadow-lg flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative bg-white text-[#1B2358] w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
                    <ShoppingCart size={18} />
                    <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center">
                      {cart.length}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-black leading-tight tabular-nums">
                      ₹ {summary.grandTotal.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-indigo-200 truncate">
                      {orderType === 'ESTIMATION' ? 'Estimation' : 'Sales'} • {paymentChoice}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSubmitError('');
                    setShowReviewSheet(true);
                  }}
                  className="bg-white/15 hover:bg-white/25 active:scale-95 text-white px-3.5 py-2 rounded-xl font-extrabold text-xs flex items-center gap-1 shrink-0 min-h-[38px]"
                >
                  {editingOrder ? 'Update Order' : 'Save Order'} <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      ) : activeTab === 'orders' ? (
        <div className="flex-1 overflow-hidden">
          <SavedOrdersTab
            orders={savedOrders}
            loading={loadingOrders}
            shopInfo={settings}
            currentUser={user}
            canEdit={canEditOrders}
            onEditOrder={handleStartEditOrder}
            onRefresh={loadOrders}
          />
        </div>
      ) : (
        <div className="flex-1 overflow-hidden">
          <StockReportTab
            orders={savedOrders}
            shopInfo={settings}
            currentUser={user}
            onSessionExpired={handleSessionExpired}
          />
        </div>
      )}

      {/* Bottom Tab Bar */}
      <nav
        className={`bg-white border-t border-slate-200 grid shrink-0 pb-safe z-30 ${
          canViewOrders && canViewStockReport
            ? 'grid-cols-3'
            : canViewOrders || canViewStockReport
            ? 'grid-cols-2'
            : 'grid-cols-1'
        }`}
      >
        <button
          type="button"
          onClick={() => setActiveTab('entry')}
          className={`py-2.5 flex flex-col items-center gap-1 text-[11px] font-bold ${
            activeTab === 'entry' ? 'text-[#1B2358]' : 'text-slate-400'
          }`}
        >
          <PlusCircle size={20} />
          <span>Order Entry</span>
        </button>
        {canViewOrders && (
          <button
            type="button"
            onClick={() => {
              setActiveTab('orders');
              loadOrders();
            }}
            className={`py-2.5 flex flex-col items-center gap-1 text-[11px] font-bold ${
              activeTab === 'orders' ? 'text-[#1B2358]' : 'text-slate-400'
            }`}
          >
            <ClipboardList size={20} />
            <span>Orders ({savedOrders.length})</span>
          </button>
        )}
        {canViewStockReport && (
          <button
            type="button"
            onClick={() => setActiveTab('report')}
            className={`py-2.5 flex flex-col items-center gap-1 text-[11px] font-bold ${
              activeTab === 'report' ? 'text-[#1B2358]' : 'text-slate-400'
            }`}
          >
            <BarChart3 size={20} />
            <span>Today Report</span>
          </button>
        )}
      </nav>

      {/* Customer Picker & New Entry Modal */}
      <CustomerPickerModal
        isOpen={showCustomerPicker}
        initialMode={canCreateCustomer ? customerPickerMode : 'select'}
        customers={customers}
        selectedCustomerId={customerId}
        allowCashWalkIn={paymentChoice === 'Cash'}
        allowCreateCustomer={canCreateCustomer}
        onSelect={(id) => setCustomerId(id)}
        onCustomerCreated={(newCustomer) => {
          setCustomers((prev) => [newCustomer, ...prev.filter((c) => Number(c.id) !== Number(newCustomer.id))]);
        }}
        onSessionExpired={handleSessionExpired}
        onClose={() => setShowCustomerPicker(false)}
      />

      {/* Order Review & Save Bottom Sheet */}
      {showReviewSheet && (
        <div className="fixed inset-0 z-50 bg-black/50 flex flex-col justify-end sm:justify-center">
          <div className="bg-white w-full sm:max-w-lg sm:mx-auto rounded-t-3xl sm:rounded-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#1B2358] text-white px-5 py-4 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-extrabold">
                  {editingOrder ? `Update ${editingOrder.orderNo}` : 'Confirm & Save Order'}
                </h3>
                <p className="text-[11px] text-indigo-200">
                  {selectedCustomer ? selectedCustomer.name : 'Cash Customer'} • {paymentChoice} •{' '}
                  {orderType === 'ESTIMATION' ? 'Estimation' : 'Sales'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowReviewSheet(false)}
                className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {(submitError || stockNotice) && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold p-3 rounded-xl">
                  {submitError || stockNotice}
                </div>
              )}

              {/* Cart Items Editable */}
              <div className="space-y-2.5">
                {summary.lineItems.map((item) => (
                  <div
                    key={item.productId}
                    className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-extrabold text-sm text-slate-900">{item.name}</div>
                        <div className="text-[11px] text-slate-500">
                          Stock: {item.stock} {item.unit}{' '}
                          {item.taxPercent > 0 ? `• GST ${item.taxPercent}%` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.productId, 0)}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                        title="Remove item"
                      >
                        <MinusCircle size={18} />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">
                          Qty
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max={enforceStockLimit ? Math.max(0, item.stock - item.freeQuantity) : undefined}
                          placeholder="0"
                          value={item.quantity === 0 ? '' : item.quantity}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            updateCartField(item.productId, 'quantity', isNaN(val) ? 0 : val);
                          }}
                          className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none focus:border-[#1B2358]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">
                          Free Qty
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max={enforceStockLimit ? Math.max(0, item.stock - item.quantity) : undefined}
                          placeholder="0"
                          value={item.freeQuantity === 0 ? '' : item.freeQuantity}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            updateCartField(item.productId, 'freeQuantity', isNaN(val) ? 0 : val);
                          }}
                          className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none focus:border-[#1B2358]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">
                          Rate (₹)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0"
                          value={item.rate === 0 ? '' : item.rate}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            updateCartField(item.productId, 'rate', isNaN(val) ? 0 : val);
                          }}
                          className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none focus:border-[#1B2358]"
                        />
                      </div>
                    </div>

                    <div className="text-right text-xs font-extrabold text-[#1B2358]">
                      Amount: ₹ {item.lineAmount.toFixed(2)}
                    </div>
                  </div>
                ))}
              </div>

              {/* Optional Notes */}
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1">
                  Order Notes (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Delivery note, remark..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:outline-none focus:border-[#1B2358]"
                />
              </div>

              {/* Totals */}
              <div className="bg-slate-900 text-white rounded-2xl p-4 space-y-1.5">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Subtotal</span>
                  <span>₹ {summary.subtotal.toFixed(2)}</span>
                </div>
                {summary.tax > 0 && (
                  <div className="flex justify-between text-xs text-slate-300">
                    <span>Tax / GST</span>
                    <span>₹ {summary.tax.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-black pt-1.5 border-t border-white/15">
                  <span>Grand Total</span>
                  <span>₹ {summary.grandTotal.toFixed(2)}</span>
                </div>
              </div>
            </div>

            <div className="p-4 bg-white border-t border-slate-200 shrink-0 pb-safe">
              <button
                type="button"
                disabled={submitting}
                onClick={handleSaveOrder}
                className="w-full bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-60 text-white py-3.5 rounded-2xl font-extrabold text-sm shadow-lg"
              >
                {submitting
                  ? editingOrder
                    ? 'Updating Order...'
                    : 'Saving Order...'
                  : editingOrder
                  ? `Update Order (${editingOrder.orderNo})`
                  : 'Save Order Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save Success Overlay */}
      {savedSuccessOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-5">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl relative">
            <button
              type="button"
              onClick={() => setSavedSuccessOrder(null)}
              aria-label="Close"
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center absolute right-4 top-4 active:scale-95"
            >
              <X size={16} />
            </button>
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 size={36} />
            </div>
            <div>
              <h3 className="text-xl font-black text-slate-900">
                {wasEditedSuccess ? 'Order Updated!' : 'Order Saved!'}
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Order <span className="font-bold text-[#1B2358]">{savedSuccessOrder.orderNo}</span>{' '}
                {wasEditedSuccess ? 'has been updated cleanly.' : 'is synced to your POS Orders tab.'}
              </p>
            </div>
            <div className="bg-slate-50 rounded-2xl p-3 text-xs space-y-1 border border-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-500">Customer:</span>
                <span className="font-bold text-slate-800">
                  {savedSuccessOrder.customer?.name || 'Cash Customer'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Type / Mode:</span>
                <span className="font-bold text-slate-800">
                  {savedSuccessOrder.orderType} • {savedSuccessOrder.paymentMode?.name || paymentChoice}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Amount:</span>
                <span className="font-black text-emerald-600">
                  ₹ {Number(savedSuccessOrder.grandTotal || 0).toFixed(2)}
                </span>
              </div>
            </div>
            {successPdfError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold px-3 py-2 rounded-xl">
                {successPdfError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={busySuccessPdf !== null}
                onClick={() => handleSuccessPdfAction('share')}
                className="w-full py-3 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-xs whitespace-nowrap flex items-center justify-center gap-1.5 active:scale-95 shadow-sm"
              >
                {busySuccessPdf === 'share' ? (
                  <Loader2 size={14} className="shrink-0 animate-spin" />
                ) : (
                  <Share2 size={14} className="shrink-0" />
                )}
                {busySuccessPdf === 'share' ? 'Sharing...' : 'Share PDF'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSavedSuccessOrder(null);
                  setActiveTab('entry');
                }}
                className="w-full py-3 px-3 rounded-xl bg-[#1B2358] hover:bg-[#242F75] text-white font-bold text-xs whitespace-nowrap flex items-center justify-center gap-1.5 active:scale-95 shadow-sm"
              >
                <Plus size={14} className="shrink-0" />
                New Order
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

