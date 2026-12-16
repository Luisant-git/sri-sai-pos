import { useState, useEffect } from 'react';
import Editor from 'react-simple-wysiwyg';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, Controller } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Store, Save, X, Settings as SettingsIcon, AlertTriangle, Download, Briefcase, Package } from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import Select from 'react-select';
import InvoicePrintModal from '../components/InvoicePrintModal';
import { formatEditDateWords } from '../utils/invoiceEdit';

const storeSettingsSchema = z.object({
  shopName: z.string().min(1, 'Shop name is required'),
  shopAddress: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  country: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Invalid email address').optional().or(z.literal('')),
  gstin: z.string().optional(),
  upiId: z.string().optional(),
  estimationUpiId: z.string().optional(),
  printFormat: z.string().optional(),
  estimationPrintFormat: z.string().optional(),
  currencySymbol: z.string().min(1, 'Currency symbol is required'),
  currencyPosition: z.string(),
  invoicePrefix: z.string().min(1, 'Prefix is required'),
  invoiceTitle: z.string().optional(),
  invoiceHeader: z.string().optional(),
  invoiceNotes: z.string().optional(),
  signatureImage: z.string().optional(),
  logoImage: z.string().optional(),
  enableTax: z.boolean().optional().default(false),
  taxType: z.string().optional().default('exclusive'),
  enableCustomerWiseRate: z.boolean().optional().default(false),
  estimationStockMaintain: z.boolean().optional().default(false),
  estimationShowGst: z.boolean().optional().default(false),
  enableService: z.boolean().optional().default(false),
  enableUnifiedPOS: z.boolean().optional().default(false),
  enableInvoiceEdit: z.boolean().optional().default(false),
  invoiceEditDays: z.preprocess(
    (val) => (val === '' || val === null || val === undefined ? null : Number(val)),
    z.number().int('Days must be a whole number').min(1, 'Days must be at least 1').nullable().optional(),
  ),
  invoiceEditFromDate: z.string().nullable().optional(),
  invoiceEditToDate: z.string().nullable().optional(),
  serviceInvoicePrefix: z.string().optional(),
  servicePrintFormat: z.string().optional(),
  panNo: z.string().optional(),
  bankName: z.string().optional(),
  bankAccountNo: z.string().optional(),
  bankBranchIfsc: z.string().optional(),
  jurisdiction: z.string().optional(),
  enableProductImage: z.boolean().optional().default(false),
  enableMfgProductImage: z.boolean().optional().default(false),
}).refine(
  (data) => !data.invoiceEditFromDate || !data.invoiceEditToDate || data.invoiceEditFromDate <= data.invoiceEditToDate,
  {
    message: 'To Date cannot be before From Date',
    path: ['invoiceEditToDate'],
  },
);

type StoreSettingsValues = z.infer<typeof storeSettingsSchema>;

const indianStates = [
  "01 - Jammu & Kashmir", "02 - Himachal Pradesh", "03 - Punjab", "04 - Chandigarh",
  "05 - Uttarakhand", "06 - Haryana", "07 - Delhi", "08 - Rajasthan", "09 - Uttar Pradesh",
  "10 - Bihar", "11 - Sikkim", "12 - Arunachal Pradesh", "13 - Nagaland", "14 - Manipur",
  "15 - Mizoram", "16 - Tripura", "17 - Meghalaya", "18 - Assam", "19 - West Bengal",
  "20 - Jharkhand", "21 - Odisha", "22 - Chhattisgarh", "23 - Madhya Pradesh", "24 - Gujarat",
  "25 - Daman & Diu", "26 - Dadra & Nagar Haveli", "27 - Maharashtra", "29 - Karnataka",
  "30 - Goa", "31 - Lakshadweep", "32 - Kerala", "33 - Tamil Nadu", "34 - Puducherry",
  "35 - Andaman & Nicobar Islands", "36 - Telangana", "37 - Andhra Pradesh", "38 - Ladakh"
];

const commonCountries = [
  "India", "Malaysia", "Singapore", "United Arab Emirates", 
  "United Kingdom", "United States", "Australia", "Canada"
];

const Settings = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmation, setResetConfirmation] = useState('');
  const [isDevUnlocked, setIsDevUnlocked] = useState(false);
  const [devPasswordInput, setDevPasswordInput] = useState('');
  const [resetType, setResetType] = useState<'transactions' | 'master' | 'full' | ''>('');
  const [sampleBillFormat, setSampleBillFormat] = useState<{ format: string; isEstimation: boolean } | null>(null);

  const sampleSale = {
    id: 0,
    invoiceNo: 'SAMPLE-001',
    date: new Date().toISOString(),
    grandTotal: 717,
    subtotal: 650,
    discount: 50,
    tax: 108,
    freightCharges: 0,
    roundOff: 9,
    paymentMode: { name: 'Cash' },
    customer: { name: 'John Doe', phone: '9876543210', address: '123 Sample Street', state: '33 - Tamil Nadu', gstNumber: '33ABCDE1234F1Z5' },
    items: [
      { product: { name: 'Product A', code: 'PRD001', hsnCode: '3808', taxPercent: 18, mrp: 180, unit: { shortCode: 'Nos' } }, quantity: 2, rate: 150, tax: 54, amount: 300 },
      { product: { name: 'Product B', code: 'PRD002', hsnCode: '3808', taxPercent: 18, mrp: 240, unit: { shortCode: 'Pcs' } }, quantity: 1, rate: 200, tax: 36, amount: 200 },
      { product: { name: 'Product C', code: 'PRD003', hsnCode: '3402', taxPercent: 12, mrp: 65, unit: { shortCode: 'Kg' } }, quantity: 3, rate: 50, tax: 18, amount: 150 },
    ]
  };

  // Fetch Settings
  const { data: settings, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const res = await api.get('/settings');
      return res.data;
    }
  });

  const { register: registerStore, handleSubmit: handleSubmitStore, reset: resetStoreForm, setValue: setValueStore, watch: watchStore, control: controlStore, getValues: getStoreValues, formState: { errors: storeErrors } } = useForm<StoreSettingsValues>({
    resolver: zodResolver(storeSettingsSchema) as any,
  });

  useEffect(() => {
    if (settings) {
      resetStoreForm({
        shopName: settings.shopName || '',
        shopAddress: settings.shopAddress || '',
        city: settings.city || '',
        state: settings.state || '',
        country: settings.country || '',
        phone: settings.phone || '',
        email: settings.email || '',
        gstin: settings.gstin || '',
        upiId: settings.upiId || '',
        estimationUpiId: settings.estimationUpiId || '',
        printFormat: settings.printFormat || 'A4',
        estimationPrintFormat: settings.estimationPrintFormat || 'A4',
        currencySymbol: settings.currencySymbol || 'RM',
        currencyPosition: settings.currencyPosition || 'before',
        invoicePrefix: settings.invoicePrefix || 'INV-',
        invoiceTitle: settings.invoiceTitle || 'INVOICE',
        invoiceHeader: settings.invoiceHeader || '',
        invoiceNotes: settings.invoiceNotes || '',
        signatureImage: settings.signatureImage || '',
        logoImage: settings.logoImage || '',
        enableTax: settings.enableTax || false,
        taxType: settings.taxType || 'exclusive',
        enableCustomerWiseRate: settings.enableCustomerWiseRate || false,
        estimationStockMaintain: settings.estimationStockMaintain || false,
        estimationShowGst: settings.estimationShowGst || false,
        enableService: settings.enableService || false,
        enableUnifiedPOS: settings.enableUnifiedPOS || false,
        enableInvoiceEdit: settings.enableInvoiceEdit || false,
        invoiceEditDays: settings.invoiceEditDays ?? null,
        invoiceEditFromDate: settings.invoiceEditFromDate ?? null,
        invoiceEditToDate: settings.invoiceEditToDate ?? null,
        serviceInvoicePrefix: settings.serviceInvoicePrefix || 'SRV-',
        servicePrintFormat: settings.servicePrintFormat || 'thermal',
        panNo: settings.panNo || '',
        bankName: settings.bankName || '',
        bankAccountNo: settings.bankAccountNo || '',
        bankBranchIfsc: settings.bankBranchIfsc || '',
        jurisdiction: settings.jurisdiction || '',
        enableProductImage: settings.enableProductImage || false,
        enableMfgProductImage: settings.enableMfgProductImage || false,
      });
    }
  }, [settings, resetStoreForm]);

  const updateSettingsMutation = useMutation({
    mutationFn: (data: StoreSettingsValues) => api.post('/settings', data),
    onSuccess: () => {
      toast.success('Store settings updated successfully');
      queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: () => toast.error('Failed to update settings')
  });

  const verifyDevMutation = useMutation({
    mutationFn: (password: string) => api.post('/settings/verify-dev-password', { password }),
    onSuccess: () => {
      setIsDevUnlocked(true);
      toast.success('Developer zone unlocked');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Invalid developer password');
    }
  });

  const resetDatabaseMutation = useMutation({
    mutationFn: (data: { type: string, password?: string }) => api.post('/settings/reset-database', data),
    onSuccess: (res) => {
      toast.success(res.data.message || 'Database has been reset.');
      setShowResetModal(false);
      setResetConfirmation('');
      setResetType('');
      // Force refresh data
      queryClient.clear();
      window.location.reload();
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to reset database');
      setShowResetModal(false);
    }
  });

  if (isLoading) return <div className="p-4">Loading settings...</div>;

  const onStoreSubmit = (data: StoreSettingsValues) => {
    updateSettingsMutation.mutate(data);
  };

  const handleReset = () => {
    if (resetConfirmation === 'TRUNCATE') {
      resetDatabaseMutation.mutate({ type: resetType, password: devPasswordInput });
    } else {
      toast.error('Please type TRUNCATE to confirm');
    }
  };

  const handleDevUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    verifyDevMutation.mutate(devPasswordInput);
  };

  return (
    <div className="bg-[#F8FAFC] min-h-[calc(100vh-64px)] p-1 flex flex-col w-full">
      
      {/* Header */}
      <div className="w-full flex flex-col md:flex-row justify-between items-start md:items-center mb-4 md:mb-2 px-2 gap-3 md:gap-0 mt-2">
        <div>
          <h1 className="text-lg md:text-xl font-bold text-[#2563EB] flex items-center gap-2">
            <span className="text-[#F59E0B]"><SettingsIcon size={18} className="md:w-5 md:h-5" /></span>
            MY ACCOUNT & STORE SETTINGS
          </h1>
          <p className="text-xs md:text-sm text-[#64748B] mt-1">Manage company details, billing currency, shop address, and account password security</p>
        </div>
        <button type="button" onClick={() => navigate('/')} className="w-full md:w-auto justify-center bg-[#E11D48] text-white font-bold text-[14px] md:text-base px-4 py-2 rounded flex items-center gap-1 transition-colors shadow-sm hover:bg-[#BE123C]">
          <X size={14} /> Close
        </button>
      </div>

      <form onSubmit={handleSubmitStore(onStoreSubmit as any)} className="w-full px-1 grid grid-cols-1 lg:grid-cols-2 gap-4">
        
        {/* Left Column - Store Settings */}
        <div className="flex flex-col gap-4">
          <div className="bg-white border border-[#E2E8F0] shadow-sm rounded-lg overflow-hidden">
            <div className="bg-[#1E293B] text-white px-3 py-2 flex items-center gap-2 text-[14px] font-bold">
              <span className="text-[#F59E0B]"><Store size={16} /></span>
              Store & Business Profile Settings
            </div>
            
            <div className="p-4 flex flex-col gap-3">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Shop / Business Name *</label>
                <input
                  {...registerStore('shopName')}
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                />
                {storeErrors.shopName && <p className="text-red-500 text-xs mt-1">{(storeErrors.shopName as any).message}</p>}
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Complete Shop Address</label>
                <textarea
                  {...registerStore('shopAddress')}
                  rows={2}
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6] resize-none"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 z-50 relative">
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">City</label>
                  <input
                    {...registerStore('city')}
                    className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#2563EB] mb-1">State (Searchable) *</label>
                  <Controller
                    name="state"
                    control={controlStore}
                    render={({ field }) => (
                      <Select
                        {...field}
                        options={[
                          { value: '', label: 'Type state name / code...' },
                          ...indianStates.map((state) => ({
                            value: state,
                            label: state
                          }))
                        ]}
                        value={field.value ? { value: field.value, label: field.value } : null}
                        onChange={(val: any) => field.onChange(val?.value || '')}
                        className="text-[13px] font-medium"
                        placeholder="Select..."
                        styles={{
                          control: (base: any) => ({
                            ...base,
                            minHeight: '38px',
                            borderColor: '#CBD5E1',
                            borderRadius: '0.25rem',
                          }),
                          singleValue: (base: any) => ({
                            ...base,
                            color: '#000000',
                            fontWeight: 'bold',
                          }),
                          input: (base: any) => ({
                            ...base,
                            color: '#000000',
                          }),
                          option: (base: any, state: any) => ({
                            ...base,
                            color: state.isSelected ? '#ffffff' : '#000000',
                            backgroundColor: state.isSelected ? '#3B82F6' : base.backgroundColor,
                          })
                        }}
                      />
                    )}
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#2563EB] mb-1">Country (Searchable)</label>
                  <Controller
                    name="country"
                    control={controlStore}
                    render={({ field }) => (
                      <Select
                        {...field}
                        options={[
                          { value: '', label: 'Select country...' },
                          ...commonCountries.map((country) => ({
                            value: country,
                            label: country
                          }))
                        ]}
                        value={field.value ? { value: field.value, label: field.value } : null}
                        onChange={(val: any) => field.onChange(val?.value || '')}
                        className="text-[13px] font-medium"
                        placeholder="Select..."
                        styles={{
                          control: (base: any) => ({
                            ...base,
                            minHeight: '38px',
                            borderColor: '#CBD5E1',
                            borderRadius: '0.25rem',
                          }),
                          singleValue: (base: any) => ({
                            ...base,
                            color: '#000000',
                            fontWeight: 'bold',
                          }),
                          input: (base: any) => ({
                            ...base,
                            color: '#000000',
                          }),
                          option: (base: any, state: any) => ({
                            ...base,
                            color: state.isSelected ? '#ffffff' : '#000000',
                            backgroundColor: state.isSelected ? '#3B82F6' : base.backgroundColor,
                          })
                        }}
                      />
                    )}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">Contact Phone Number</label>
                  <input
                    {...registerStore('phone')}
                    className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">Support Email</label>
                  <input
                    {...registerStore('email')}
                    className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">GSTIN / Tax ID</label>
                  <input
                    {...registerStore('gstin')}
                    className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    placeholder="E.g., 33ABCDE1234F1Z5"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">PAN No <span className="text-gray-400 font-normal">(Auto-derived from GSTIN if blank)</span></label>
                  <input
                    {...registerStore('panNo')}
                    className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6] uppercase"
                    placeholder="E.g., AAUCM0008R"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">Company UPI ID <span className="text-gray-400 font-normal">(Sales Invoice)</span></label>
                  <input
                    {...registerStore('upiId')}
                    className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    placeholder="e.g. yourname@upi"
                  />
                  <p className="text-[11px] text-[#64748B] mt-1">Leave empty to disable QR code on invoices.</p>
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">Estimation UPI ID <span className="text-gray-400 font-normal">(Estimation Bill)</span></label>
                  <input
                    {...registerStore('estimationUpiId')}
                    className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    placeholder="e.g. personal@upi"
                  />
                  <p className="text-[11px] text-[#64748B] mt-1">Separate UPI for estimation bills. Leave empty to use Company UPI.</p>
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-4 mt-2">
                <div className="flex items-center gap-2 text-[#475569] font-bold text-[13px] mb-3">
                  <span>🖨️</span> Sales Invoice Print Format
                </div>
                <div className="grid grid-cols-3 gap-3 mb-4">
                  {[{value:'A4',label:'A4',desc:'Standard full page (210×297mm)'},{value:'A5',label:'A5',desc:'Half page (210×148mm)'},{value:'Thermal',label:'Thermal',desc:'Receipt roll (80mm width)'}].map((fmt) => (
                    <div key={fmt.value} className="flex flex-col gap-1">
                      <label className={`cursor-pointer rounded-lg border-2 p-3 flex flex-col gap-1 transition-all ${watchStore('printFormat') === fmt.value ? 'border-[#3B82F6] bg-[#EFF6FF]' : 'border-[#E2E8F0] bg-white hover:border-[#93C5FD]'}`}>
                        <input type="radio" {...registerStore('printFormat')} value={fmt.value} className="hidden" />
                        <span className={`text-[13px] font-bold ${watchStore('printFormat') === fmt.value ? 'text-[#1D4ED8]' : 'text-[#1F2937]'}`}>{fmt.label}</span>
                        <span className="text-[10px] text-[#64748B]">{fmt.desc}</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          localStorage.setItem('invoicePrintFormat', fmt.value.toLowerCase());
                          setSampleBillFormat({ format: fmt.value, isEstimation: false });
                        }}
                        className="w-full flex items-center justify-center gap-1 text-[11px] font-bold text-[#2563EB] border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded py-1 transition-colors"
                      >
                        <Download size={11} /> Sample Bill
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2 text-[#475569] font-bold text-[13px] mb-3 mt-4">
                  <span>🖨️</span> Est Invoice Print Format
                </div>
                <div className="grid grid-cols-3 gap-3 mb-4">
                  {[{value:'A4',label:'A4',desc:'Standard full page (210×297mm)'},{value:'A5',label:'A5',desc:'Half page (210×148mm)'},{value:'Thermal',label:'Thermal',desc:'Receipt roll (80mm width)'}].map((fmt) => (
                    <div key={fmt.value} className="flex flex-col gap-1">
                      <label className={`cursor-pointer rounded-lg border-2 p-3 flex flex-col gap-1 transition-all ${watchStore('estimationPrintFormat') === fmt.value ? 'border-[#3B82F6] bg-[#EFF6FF]' : 'border-[#E2E8F0] bg-white hover:border-[#93C5FD]'}`}>
                        <input type="radio" {...registerStore('estimationPrintFormat')} value={fmt.value} className="hidden" />
                        <span className={`text-[13px] font-bold ${watchStore('estimationPrintFormat') === fmt.value ? 'text-[#1D4ED8]' : 'text-[#1F2937]'}`}>{fmt.label}</span>
                        <span className="text-[10px] text-[#64748B]">{fmt.desc}</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          localStorage.setItem('estimationPrintFormat', fmt.value.toLowerCase());
                          setSampleBillFormat({ format: fmt.value, isEstimation: true });
                        }}
                        className="w-full flex items-center justify-center gap-1 text-[11px] font-bold text-[#2563EB] border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded py-1 transition-colors"
                      >
                        <Download size={11} /> Sample Bill
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-4 mt-2">
                <div className="flex items-center gap-2 text-[#475569] font-bold text-[13px] mb-2">
                  <span className="text-[#64748B]"><Store size={14} /></span> Currency & Regional Settings
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[12px] font-bold text-[#334155] mb-1">Currency Symbol</label>
                    <input
                      {...registerStore('currencySymbol')}
                      className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-bold text-[#334155] mb-1">Currency Position</label>
                    <select
                      {...registerStore('currencyPosition')}
                      className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    >
                      <option value="before">Before Amount (e.g. RS 100.00)</option>
                      <option value="after">After Amount (e.g. 100.00 RS)</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-4 mt-2">
                <div className="flex items-center gap-2 text-[#475569] font-bold text-[13px] mb-2">
                  <span className="text-[#64748B]"><AlertTriangle size={14} /></span> Tax Settings
                </div>
                <div className="flex flex-col gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...registerStore('enableTax')} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Enable Tax (GST/VAT) Module</span>
                  </label>
                  
                  {watchStore('enableTax') && (
                    <div>
                      <label className="block text-[12px] font-bold text-[#334155] mb-1">Tax Calculation Type</label>
                      <select
                        {...registerStore('taxType')}
                        className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                      >
                        <option value="exclusive">Exclusive (Tax added on top of product rate)</option>
                        <option value="inclusive">Inclusive (Tax already included in product rate)</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-4 mt-2">
                <div className="flex items-center gap-2 text-[#475569] font-bold text-[13px] mb-2">
                  <span className="text-[#64748B]"><AlertTriangle size={14} /></span> Sales & Estimation Features
                </div>
                <div className="flex flex-col gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...registerStore('enableCustomerWiseRate')} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Enable Customer-Wise Product Rates</span>
                  </label>
                  <p className="text-xs text-gray-500 italic ml-6 -mt-3">If enabled, you can define custom product rates per customer in the Customer Master, which overrides standard retail rates during POS billing.</p>
                          <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...registerStore('estimationStockMaintain')} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Maintain Stock on Estimation</span>
                  </label>
                  <p className="text-xs text-gray-500 italic ml-6 -mt-3">If enabled, creating an estimation will dynamically deduct from product inventory exactly like a regular sale.</p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...registerStore('estimationShowGst')} className="w-4 h-4 rounded border-gray-300 text-amber-600 focus:ring-amber-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Show Rate With GST in Estimation (Form & Bill)</span>
                  </label>
                  <p className="text-xs text-gray-500 italic ml-6 -mt-3">If enabled, Estimation entry shows GST % & With-GST columns, and Estimation Bill/Invoice prints Rate & Amount inclusive of GST (without separate GST columns).</p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox"
                      checked={!!watchStore('enableInvoiceEdit')}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setValueStore('enableInvoiceEdit', checked, { shouldDirty: true });
                        updateSettingsMutation.mutate({ ...getStoreValues(), enableInvoiceEdit: checked } as any);
                      }}
                      className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Enable Invoice Editing</span>
                  </label>
                  <p className="text-xs text-gray-500 italic ml-6 -mt-3">
                    {watchStore('invoiceEditFromDate') && watchStore('invoiceEditToDate')
                      ? `If enabled, users can edit purchase, sales, estimation, and service bills from ${formatEditDateWords(watchStore('invoiceEditFromDate'))} to ${formatEditDateWords(watchStore('invoiceEditToDate'))}.`
                      : watchStore('invoiceEditFromDate')
                        ? `If enabled, users can edit purchase, sales, estimation, and service bills from ${formatEditDateWords(watchStore('invoiceEditFromDate'))} onwards.`
                        : watchStore('invoiceEditToDate')
                          ? `If enabled, users can edit purchase, sales, estimation, and service bills up to ${formatEditDateWords(watchStore('invoiceEditToDate'))}.`
                          : watchStore('invoiceEditDays')
                            ? `If enabled, users can edit purchase, sales, estimation, and service bills within ${watchStore('invoiceEditDays')} days of their date.`
                            : 'If enabled and no dates are set, users can edit all purchase, sales, estimation, and service bills (Unlimited).'}
                  </p>
                  
                  {watchStore('enableInvoiceEdit') && (
                    <div className="ml-6 -mt-2">
                      <div className="flex flex-wrap items-start gap-4">
                        <div>
                          <label className="block text-[12px] font-bold text-[#334155] mb-1">
                            From Date (leave empty for Unlimited)
                          </label>
                          <input
                            type="date"
                            value={watchStore('invoiceEditFromDate') || ''}
                            max={watchStore('invoiceEditToDate') || undefined}
                            onChange={(e) => {
                              const val = e.target.value || null;
                              setValueStore('invoiceEditFromDate', val, { shouldDirty: true, shouldValidate: true });
                              setValueStore('invoiceEditDays', null, { shouldDirty: true });
                            }}
                            className="w-44 px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6] bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[12px] font-bold text-[#334155] mb-1">
                            To Date (leave empty for Unlimited)
                          </label>
                          <input
                            type="date"
                            value={watchStore('invoiceEditToDate') || ''}
                            min={watchStore('invoiceEditFromDate') || undefined}
                            onChange={(e) => {
                              const val = e.target.value || null;
                              setValueStore('invoiceEditToDate', val, { shouldDirty: true, shouldValidate: true });
                              setValueStore('invoiceEditDays', null, { shouldDirty: true });
                            }}
                            className="w-44 px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6] bg-white"
                          />
                        </div>
                      </div>
                      {storeErrors.invoiceEditToDate && (
                        <p className="text-red-500 text-xs mt-1">{(storeErrors.invoiceEditToDate as any).message}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-4 mt-2">
                <div className="flex items-center gap-2 text-[#475569] font-bold text-[13px] mb-2">
                  <span className="text-[#64748B]"><Briefcase size={14} /></span> Service Management Settings
                </div>
                <div className="flex flex-col gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...registerStore('enableService')} className="w-4 h-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Enable Service Management Module</span>
                  </label>
                  <p className="text-xs text-gray-500 italic ml-6 -mt-3">Activates a dedicated module for managing and billing non-inventory services. Ideal for consulting, labor charges, and service-oriented businesses.</p>
                  
                  {/* {watchStore('enableService') && (
                    <label className="flex items-center gap-2 cursor-pointer ml-6">
                      <input type="checkbox" {...registerStore('enableUnifiedPOS')} className="w-4 h-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500" />
                      <span className="text-[13px] font-bold text-[#334155]">Enable Unified POS (Mix Products and Services)</span>
                    </label>
                  )} */}

                  {watchStore('enableService') && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 ml-0">
                      <div>
                        <label className="block text-[12px] font-bold text-[#334155] mb-1">Service Invoice Prefix</label>
                        <input
                          {...registerStore('serviceInvoicePrefix')}
                          placeholder="e.g. SRV-"
                          className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#7C3AED]"
                        />
                        <p className="text-[11px] text-[#64748B] mt-1">Service bills will use this prefix (e.g. SRV-00001)</p>
                      </div>
                      <div>
                        <label className="block text-[12px] font-bold text-[#334155] mb-1">Service Print Format</label>
                        <select
                          {...registerStore('servicePrintFormat')}
                          className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#7C3AED]"
                        >
                          <option value="thermal">Thermal (3-inch / 80mm)</option>
                          {/* <option value="a4">A4 Page</option>
                          <option value="a5">A5 Page</option> */}
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-4 mt-2">
                <div className="flex items-center gap-2 text-[#475569] font-bold text-[13px] mb-2">
                  <span className="text-[#64748B]"><Package size={14} /></span> Product Image Settings
                </div>
                <div className="flex flex-col gap-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...registerStore('enableProductImage')} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Enable Product Image Upload (Product Master)</span>
                  </label>
                  <p className="text-xs text-gray-500 italic ml-6 -mt-2">If enabled, Product Master shows an image upload field, product thumbnail column, and image preview.</p>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...registerStore('enableMfgProductImage')} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    <span className="text-[13px] font-bold text-[#334155]">Enable Product Image Upload (Product Mfg)</span>
                  </label>
                  <p className="text-xs text-gray-500 italic ml-6 -mt-2">If enabled, Manufacturing Product Master separately shows an image upload field, thumbnail column, and image preview.</p>
                </div>
              </div>

              <div className="flex justify-end mt-4">
                <button 
                  type="submit"
                  disabled={updateSettingsMutation.isPending}
                  className="bg-[#0F172A] hover:bg-[#334155] text-white px-4 py-1.5 rounded font-bold text-[13px] flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  <Save size={16} /> Save Store Settings
                </button>
              </div>

            </div>
          </div>
        </div>

        {/* Right Column - Security & Reset */}
        <div className="flex flex-col gap-4">
          <div className="bg-white border border-[#E2E8F0] shadow-sm rounded-lg overflow-hidden">
            <div className="bg-[#1E293B] text-white px-3 py-2 flex items-center gap-2 text-[14px] font-bold">
              <span className="text-[#F59E0B]"><SettingsIcon size={16} /></span>
              Invoice & Bill Numbering Settings
            </div>
            
            <div className="p-4 flex flex-col gap-3">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Invoice Number Prefix</label>
                <input
                  {...registerStore('invoicePrefix')}
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                />
                <p className="text-[11px] text-[#64748B] mt-1">Generated sales bills will use this prefix (e.g. <span className="text-[#2563EB] font-bold">{settings?.invoicePrefix || 'INV-'}788839</span>)</p>
              </div>
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Invoice Title</label>
                <input
                  {...registerStore('invoiceTitle')}
                  placeholder="e.g. TAX INVOICE"
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                />
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Jurisdiction Notice <span className="text-gray-400 font-normal">(Footer)</span></label>
                <input
                  {...registerStore('jurisdiction')}
                  placeholder="e.g. SUBJECT TO KRISHNAGIRI DT JURISDICTION"
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                />
              </div>

              <div className="border-t border-[#E2E8F0] pt-3 mt-1">
                <p className="text-[12px] font-bold text-[#1E293B] mb-2">Company's Bank Details (Printed on Tax Invoice)</p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#334155] mb-1">Bank Name</label>
                    <input
                      {...registerStore('bankName')}
                      placeholder="e.g. ICICI BANK"
                      className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#334155] mb-1">Account No</label>
                    <input
                      {...registerStore('bankAccountNo')}
                      placeholder="e.g. 407305005363"
                      className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#334155] mb-1">Branch & IFSC Code</label>
                    <input
                      {...registerStore('bankBranchIfsc')}
                      placeholder="e.g. ICIC0004073"
                      className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Invoice Footer Notes (Terms & Conditions)</label>
                <div className="border border-[#CBD5E1] rounded overflow-hidden">
                  <Editor
                    value={watchStore('invoiceNotes') || ''}
                    onChange={(e: any) => setValueStore('invoiceNotes', e.target.value)}
                    containerProps={{ style: { height: '150px', fontSize: '13px', color: 'black', fontWeight: '500' } }}
                  />
                </div>
                <p className="text-[11px] text-[#64748B] mt-1">These notes will be printed at the bottom of all sales receipts. Supports multiple lines.</p>
              </div>
              
              <div className="border-t border-[#E2E8F0] pt-4 mt-2">
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Company Logo (For Invoices)</label>
                {watchStore('logoImage') && (
                  <div className="mb-3 p-2 border border-[#E2E8F0] rounded-lg inline-block bg-[#F8FAFC] relative group">
                    <button 
                      type="button" 
                      onClick={() => setValueStore('logoImage', '', { shouldDirty: true, shouldValidate: true })}
                      className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 shadow-sm hover:bg-red-600 transition-colors"
                      title="Remove Logo"
                    >
                      <X size={14} />
                    </button>
                    <img src={watchStore('logoImage') || ''} alt="Company Logo" className="h-16 object-contain" />
                  </div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const formData = new FormData();
                      formData.append('image', file);
                      try {
                        const toastId = toast.loading('Uploading logo...');
                        const response = await api.post('/settings/upload-logo', formData, {
                          headers: { 'Content-Type': 'multipart/form-data' }
                        });
                        setValueStore('logoImage', response.data.url, { shouldValidate: true, shouldDirty: true });
                        toast.success('Logo uploaded successfully', { id: toastId });
                      } catch (error) {
                        toast.error('Failed to upload logo');
                      }
                    }
                  }}
                  className="w-full text-base file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:text-base file:font-bold file:bg-[#EFF6FF] file:text-[#2563EB] hover:file:bg-[#DBEAFE] cursor-pointer"
                />
                <p className="text-[11px] text-[#64748B] mt-1 mb-6">Upload a company logo to display on printed invoices. Best with transparent background (PNG).</p>

                <label className="block text-[12px] font-bold text-[#334155] mb-1">Authorised Signature Image</label>
                {watchStore('signatureImage') && (
                  <div className="mb-3 p-2 border border-[#E2E8F0] rounded-lg inline-block bg-[#F8FAFC] relative group">
                    <button 
                      type="button" 
                      onClick={() => setValueStore('signatureImage', '', { shouldDirty: true, shouldValidate: true })}
                      className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 shadow-sm hover:bg-red-600 transition-colors"
                      title="Remove Signature"
                    >
                      <X size={14} />
                    </button>
                    <img src={watchStore('signatureImage') || ''} alt="Signature" className="h-20 object-contain" />
                  </div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const formData = new FormData();
                      formData.append('image', file);
                      try {
                        const toastId = toast.loading('Uploading signature...');
                        const response = await api.post('/settings/upload-signature', formData, {
                          headers: { 'Content-Type': 'multipart/form-data' }
                        });
                        setValueStore('signatureImage', response.data.url, { shouldValidate: true, shouldDirty: true });
                        toast.success('Signature image uploaded successfully', { id: toastId });
                      } catch (error) {
                        toast.error('Failed to upload signature image');
                      }
                    }
                  }}
                  className="w-full text-base file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:text-base file:font-bold file:bg-[#EFF6FF] file:text-[#2563EB] hover:file:bg-[#DBEAFE] cursor-pointer"
                />
                <p className="text-[11px] text-[#64748B] mt-1">Upload a clear signature image. Best with transparent background (PNG).</p>
              </div>
              
              <div className="flex justify-end mt-2">
                <button 
                  type="submit"
                  disabled={updateSettingsMutation.isPending}
                  className="bg-[#0F172A] hover:bg-[#334155] text-white px-4 py-1.5 rounded font-bold text-[13px] flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  <Save size={16} /> Save Invoice Settings
                </button>
              </div>
            </div>
          </div>
          
          {/* Password Management temporarily disabled as requested */}
          {/*
          <form onSubmit={handleSubmitPassword(onPasswordSubmit as any)} className="bg-white border border-[#E2E8F0] shadow-sm rounded-lg overflow-hidden">
            <div className="bg-[#1E293B] text-white px-3 py-2 flex items-center gap-2 text-[14px] font-bold">
              <span className="text-[#38BDF8]"><Shield size={16} /></span>
              Security & Password Management
            </div>
            <div className="p-5 flex flex-col gap-4">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">User Account</label>
                <div className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded text-base text-[#475569] font-medium">
                  Administrator (admin)
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Current Password *</label>
                <input
                  {...registerPassword('currentPassword')}
                  type="password"
                  placeholder="Enter current password"
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                />
                {passwordErrors.currentPassword && <p className="text-red-500 text-xs mt-1">{(passwordErrors.currentPassword as any).message}</p>}
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">New Password *</label>
                <input
                  {...registerPassword('newPassword')}
                  type="password"
                  placeholder="Enter new password"
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                />
                {passwordErrors.newPassword && <p className="text-red-500 text-xs mt-1">{(passwordErrors.newPassword as any).message}</p>}
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">Confirm New Password *</label>
                <input
                  {...registerPassword('confirmPassword')}
                  type="password"
                  placeholder="Re-enter new password"
                  className="w-full px-2 py-1.5 border border-[#CBD5E1] rounded text-[13px] outline-none focus:border-[#3B82F6]"
                />
                {passwordErrors.confirmPassword && <p className="text-red-500 text-xs mt-1">{(passwordErrors.confirmPassword as any).message}</p>}
              </div>

              <button 
                type="submit"
                disabled={updatePasswordMutation.isPending}
                className="w-full bg-[#F59E0B] hover:bg-[#D97706] text-white py-2.5 rounded font-bold text-base flex justify-center items-center gap-2 transition-colors mt-2 disabled:opacity-50"
              >
                <Shield size={16} /> Update Account Password
              </button>
            </div>
          </form>
          */}

          <div className="bg-white border border-[#E2E8F0] shadow-sm rounded-lg p-5">
            <h2 className="text-[14px] font-bold text-[#E11D48] flex items-center gap-2 mb-4">
              <AlertTriangle size={16} /> Database Reset Zone
            </h2>
            
            {!isDevUnlocked ? (
              <div className="bg-[#FFF1F2] border border-[#FECDD3] rounded-lg p-4 flex flex-col gap-3">
                <p className="text-[13px] text-[#BE123C] font-bold">
                  Developer zone locked. Enter developer password to access dangerous operations.
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder="Developer Password"
                    value={devPasswordInput}
                    onChange={(e) => setDevPasswordInput(e.target.value)}
                    className="flex-1 px-3 py-2 border border-[#FDA4AF] rounded text-[13px] outline-none focus:border-[#E11D48]"
                  />
                  <button 
                    type="button"
                    onClick={handleDevUnlock}
                    disabled={verifyDevMutation.isPending || !devPasswordInput}
                    className="bg-[#E11D48] hover:bg-[#BE123C] text-white px-4 py-2 rounded font-bold text-[13px] transition-colors disabled:opacity-50"
                  >
                    Unlock
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-[#64748B] mb-2">
                  Select a section to reset. This action is irreversible.
                </p>
                
                <button type="button" 
                  onClick={() => { setResetType('transactions'); setShowResetModal(true); }}
                  className="w-full border border-[#F59E0B] text-[#D97706] hover:bg-[#FEF3C7] py-2.5 rounded font-bold text-base flex justify-center items-center gap-2 transition-colors"
                >
                  <AlertTriangle size={14} /> Reset Transactions Only
                </button>
                
                <button type="button" 
                  onClick={() => { setResetType('master'); setShowResetModal(true); }}
                  className="w-full border border-[#E11D48] text-[#E11D48] hover:bg-[#FFF1F2] py-2.5 rounded font-bold text-base flex justify-center items-center gap-2 transition-colors"
                >
                  <AlertTriangle size={14} /> Reset Master Data & Transactions
                </button>
                
                <button type="button" 
                  onClick={() => { setResetType('full'); setShowResetModal(true); }}
                  className="w-full bg-[#E11D48] hover:bg-[#BE123C] text-white py-2.5 rounded font-bold text-base flex justify-center items-center gap-2 transition-colors"
                >
                  <AlertTriangle size={14} /> Full Database Reset
                </button>
              </div>
            )}
          </div>

        </div>
      </form>

      {/* Sample Bill Modal */}
      {sampleBillFormat && (
        <InvoicePrintModal
          isOpen={true}
          onClose={() => setSampleBillFormat(null)}
          sale={sampleSale}
          isEstimation={sampleBillFormat.isEstimation}
          forceFormat={sampleBillFormat.format.toLowerCase() as 'a4' | 'a5' | 'thermal'}
        />
      )}

      {/* Reset Confirmation Modal */}
      {showResetModal && (
        <div className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4">
          <div className="bg-white rounded shadow-lg w-full max-w-sm overflow-hidden flex flex-col p-6">
            <div className="flex justify-center mb-4 text-[#E11D48]">
              <AlertTriangle size={48} />
            </div>
            <h3 className="text-center font-bold text-[18px] text-[#1E293B] mb-2">Are you sure?</h3>
            <p className="text-center text-[13px] text-[#64748B] mb-4">
              {resetType === 'transactions' && "All Sales, Purchases, Expenses, and Returns will be deleted. Stock quantities will be reset to 0. Master data will remain intact."}
              {resetType === 'master' && "All Master data (Products, Suppliers, Customers, etc) AND all transactions will be deleted."}
              {resetType === 'full' && "The entire database (except Settings and Users) will be permanently deleted."}
            </p>
            <p className="text-center text-[13px] text-[#BE123C] font-bold mb-4">This action is irreversible.</p>
            
            <label className="block text-[12px] font-bold text-[#334155] mb-1">Type TRUNCATE to confirm</label>
            <input 
              type="text"
              value={resetConfirmation}
              onChange={(e) => setResetConfirmation(e.target.value)}
              placeholder="TRUNCATE"
              className="w-full px-3 py-2 border border-[#CBD5E1] rounded text-base outline-none focus:border-[#E11D48] mb-4 uppercase"
            />

            <div className="flex gap-2">
              <button type="button" 
                onClick={() => { setShowResetModal(false); setResetConfirmation(''); setResetType(''); }}
                className="flex-1 bg-[#F1F5F9] text-[#475569] font-bold py-2 rounded text-base hover:bg-[#E2E8F0]"
              >
                Cancel
              </button>
              <button type="button" 
                onClick={handleReset}
                disabled={resetConfirmation !== 'TRUNCATE' || resetDatabaseMutation.isPending}
                className="flex-1 bg-[#E11D48] text-white font-bold py-2 rounded text-base hover:bg-[#BE123C] disabled:opacity-50"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default Settings;
