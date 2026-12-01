import PurchaseReportWorkspace from './src/PurchaseReportWorkspace';
import ContactHistoryWorkspace from './src/ContactHistoryWorkspace';
import {dueContactInteractions,normalizeContactInteractions,type ContactInteraction,type ContactType} from './src/domain/contact-history';
import {advanceRecurringExpense,localCalendarDate,normalizeRecurringExpenses,type RecurringExpense} from './src/domain/recurring-expenses';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import SupplierRfqWorkspace from './src/SupplierRfqWorkspace';
import {normalizeSupplierRfqs, type SupplierRfq, type SupplierRfqOrderLine} from './src/domain/supplier-rfq';
import {normalizeParkedSales, type ParkedSale} from './src/pos';
import {SafeAreaView, View, Text, Pressable, ScrollView, TextInput, StyleSheet, Alert, ActivityIndicator, StatusBar as NativeStatusBar, Platform, Image, Modal} from 'react-native';
import {StatusBar} from 'expo-status-bar';
import {readAppData, writeAppData, createBackup, restoreBackup} from './src/storage';
import {appendProductPhoto, productPhotos, removeProductPhoto, serializeProductPhotos} from './src/product-gallery';
import {fingerprintJpegDataUri} from './src/image-fingerprint';
import {rankUniqueProductImageMatches} from './src/domain/image-search';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import QuoteWorkspace, {QuoteRecord, QuoteConversionType} from './src/QuoteWorkspace';
import PosWorkspace from './src/PosWorkspace';
import ProjectsWorkspace from './src/ProjectsWorkspace';
import {ProjectRecord,ProjectStatus,ProjectTaskPriority,addProjectTask,createProject,normalizeProjects,setProjectTaskDone} from './src/projects';
import SalesReturnWorkspace from './src/SalesReturnWorkspace';
import {applyCustomerCreditsToSalesReturns,createSalesReturn,normalizeSalesReturns,recordCustomerRefund,SaleForReturn,SalesReturnRecord} from './src/domain/sales-returns';
import {convertQuote as createConvertedDocument, ConvertedDocument, type QuoteForConversion, isValidIsoDate} from './src/domain/document-conversion';
import {allocateCreditNoteAcrossInvoices,allocatePaymentAcrossInvoices,applyExistingCustomerCredits,applyExistingCustomerCreditsWhenSelected,applyPaymentToInvoice} from './src/domain/payment-allocation';
import {allocatePaymentAcrossCustomerDebt, calculateCustomerBalances} from './src/domain/customer-balances';
import {canExtendCredit, normalizeCreditTerms, normalizeOpeningBalanceCentimes} from './src/domain/contact-credit';
import {StockMovement, Warehouse, DEFAULT_WAREHOUSE, normalizeWarehouses, setWarehouseActive, validateWarehouse, warehouseStock, validateStockDemand, createStockCount, applyStockCount, transferStock} from './src/inventory';
import {translate, getLayoutDirection} from './src/i18n';
import {CompanyProfile, EMPTY_COMPANY_PROFILE, normalizeCompanyProfile} from './src/company-profile';
import {buildCsv, CsvCell} from './src/domain/csv-export';
import {calculateProfitLoss} from './src/domain/profit-loss';
import {BUSINESS_LEDGER_HEADERS,buildBusinessLedgerRows} from './src/domain/business-ledger';
import {filterByDateRange,validateDateRange} from './src/report-filters';
import {normalizePurchasePaidAmount,reconcileSupplierInvoice,parseSupplierInvoiceTotal,supplierPurchaseTotal,type SupplierInvoiceReference,normalizeSupplierPayments,purchaseOutstanding,recordSupplierPayment,recordSupplierOpeningPayment,supplierAccountBalances,SupplierAccountPayment} from './src/supplier-account';
import {calculateDueDate,isPastDue} from './src/domain/due-dates';
import {canDeleteCustomer,canDeleteSupplier} from './src/domain/contact-deletion';
import {buildCashRegisterRows,calculateCashBalance,EMPTY_CASH_ACCOUNT,normalizeCashAccount,recordManualCashEntry,setCashOpeningBalance,CashAccount} from './src/domain/cash-register';
import {BankAccount,BankTransfer,BankStatementLine,BankLedgerEntry,BankReconciliationRecord,calculateBankBalance,createBankAccount,deleteBankAccount,matchBankStatementLines,normalizeBankAccounts,normalizeBankTransfers,normalizeBankStatementLines,normalizeBankReconciliationHistory,parseBankStatementCsv,reconcileBankStatement,recordBankTransfer,renameBankAccount} from './src/domain/bank-accounts';

const GOLD = '#D6AE55';
const htmlSafe=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;');
const tryCalculateDueDate=(issueDate:string,paymentDelayDays?:number)=>{try{return calculateDueDate(issueDate,paymentDelayDays);}catch{return null;}};
const selectActiveWarehouse=(warehouses:Warehouse[],preferred:unknown)=>
  (warehouses.find(item=>item.id===preferred&&item.active)??warehouses.find(item=>item.active)??DEFAULT_WAREHOUSE).id;
const modules = [
  {ar:'المنتجات',en:'Products',icon:'▦'}, {ar:'نقطة البيع',en:'Point of Sale',icon:'🛒'}, {ar:'الزبناء',en:'Customers',icon:'♙'}, 
  {ar:'الموردون',en:'Suppliers',icon:'♧'}, {ar:'طلبات الأثمان',en:'Supplier price requests',icon:'▧'}, {ar:'المبيعات',en:'Sales',icon:'↗'},
  {ar:'المشتريات',en:'Purchases',icon:'↙'}, {ar:'المخزون',en:'Stock',icon:'▤'},
  {ar:'عروض الأسعار',en:'Quotes / Devis',icon:'▧'}, {ar:'فاتورة مباشرة',en:'Direct invoice',icon:'＋'}, {ar:'الفواتير',en:'Invoices',icon:'▣'},
  {ar:'طلبات الزبناء',en:'Customer orders',icon:'▧'}, {ar:'فاتورة أولية',en:'Proforma',icon:'▤'},
  {ar:'Bon de sortie',en:'Delivery notes',icon:'⇧'}, {ar:'المصاريف',en:'Expenses',icon:'−'},
  {ar:'المشاريع',en:'Projects',icon:'◈'},
  {ar:'الإشعارات الدائنة',en:'Credit notes',icon:'↩'},
  {ar:'النسخ الاحتياطي',en:'Backup & Restore',icon:'↻'},
  {ar:'الإعدادات',en:'Settings',icon:'⚙'},
  {ar:'الأداءات',en:'Payments',icon:'د.م'}, {ar:'الصندوق',en:'Cash register',icon:'◉'}, {ar:'التقارير',en:'Reports',icon:'▥'},
];
type Product = {id:number; name:string; price:number; qty:number; costPrice?:number; reference?:string; barcode?:string; category?:string; brand?:string; unit?:string; variant?:string; photoData?:string; photoGallery?:string[]};
type Customer = {id:number; name:string; phone?:string; address?:string; ice?:string; rc?:string; ifNumber?:string; creditLimitCentimes?:number; paymentDelayDays?:number; openingBalanceCentimes?:number};
type Sale = {id:number; productId?:number; warehouseId?:string; documentId?:number; productName:string; customerName:string; qty:number; unitPrice:number; unitCost?:number; total:number; date:string; paymentMethod?:string; bankAccountId?:string;discount?:number};
type SupplierOrderLine = {productId:number; productName:string; qty:number; unitCost:number};
type SupplierOrder = {id:number; rfqId?:number; supplierId:number; date:string} & (SupplierOrderLine | {lines:SupplierOrderLine[]});
const supplierOrderLines=(order:SupplierOrder)=>'lines' in order?order.lines:[order];
type Purchase = {id:number; supplierInvoice?:SupplierInvoiceReference; supplierInvoicePayableCentimes?:number; supplierOrderId?:number; supplierOrderProductId?:number; receiptGroupId?:number; productName:string; supplierName:string; qty:number; unitCost:number; total:number; paidAmount?:number; paymentMethod?:string;bankAccountId?:string; date:string;paymentDelayDays?:number};
type Expense = {id:number; category?:string; occurrenceDate?:string; recurringExpenseId?:number; title:string; amount:number; date:string; projectId?:number; paymentMethod?:string;bankAccountId?:string};
type Supplier = {id:number; name:string; phone?:string; address?:string; ice?:string; rc?:string; ifNumber?:string; creditLimitCentimes?:number; paymentDelayDays?:number; openingBalanceCentimes?:number};
type Quote = QuoteRecord;
type CommercialDocument = ConvertedDocument & {paidCentimes?:number;creditedCentimes?:number};
type Payment = {id:number; customerName:string; amount:number; method:string; date:string; note:string; documentId?:number; allocations?:{documentId:number;amountCentimes:number}[];openingBalanceAppliedCentimes?:number;bankAccountId?:string;reference?:string};
export default function App() {
  const [screen,setScreen]=useState('الرئيسية');
  const [reportStart,setReportStart]=useState(''); const [reportEnd,setReportEnd]=useState(''); const [appliedReportRange,setAppliedReportRange]=useState<{from:string;to:string}|null>(null);
  const [search,setSearch]=useState(''); const [productSearch,setProductSearch]=useState(''); const [photoGallery,setPhotoGallery]=useState<string[]>([]); const [photoPreview,setPhotoPreview]=useState<string|null>(null);
  const [imageSearchActive,setImageSearchActive]=useState(false); const [imageSearchBusy,setImageSearchBusy]=useState(false); const [imageSearchPreview,setImageSearchPreview]=useState<string|null>(null); const [imageSearchMatches,setImageSearchMatches]=useState<Array<{id:number;distance:number}>>([]);
  const imageFingerprintCache=useRef(new Map<string,{photo:string;fingerprint:string}>());
  const [language,setLanguage]=useState<'AR'|'FR'>('AR');
  const [companyProfile,setCompanyProfile]=useState<CompanyProfile>({...EMPTY_COMPANY_PROFILE});
  const updateCompanyProfile=(key:keyof CompanyProfile,value:string)=>setCompanyProfile(current=>({...current,[key]:value}));
  const tr=(value:string)=>translate(language,value);
  const [products,setProducts]=useState<Product[]>([]);
  const [stockMovements,setStockMovements]=useState<StockMovement[]>([]);
  const [warehouses,setWarehouses]=useState<Warehouse[]>([{...DEFAULT_WAREHOUSE}]);
  const [activeWarehouseId,setActiveWarehouseId]=useState('main');
  const [warehouseName,setWarehouseName]=useState('');
  const [warehouseAddress,setWarehouseAddress]=useState('');
  const [transferProductId,setTransferProductId]=useState('');
  const [transferTargetId,setTransferTargetId]=useState('');
  const [transferQuantity,setTransferQuantity]=useState('1');
  const [stockCountInputs,setStockCountInputs]=useState<Record<string,string>>({});
  const [customers,setCustomers]=useState<Customer[]>([]);
  const [editingCustomerId,setEditingCustomerId]=useState<number|null>(null);
  const [sales,setSales]=useState<Sale[]>([]);
  const [contactInteractions,setContactInteractions]=useState<ContactInteraction[]>([]);
  const [historyContact,setHistoryContact]=useState<{id:number;name:string;type:ContactType}|null>(null);
  const [expenseSchedules,setExpenseSchedules]=useState<RecurringExpense[]>([]);
  const [expenseCategory,setExpenseCategory]=useState('');
  const [expenseCategoryFilter,setExpenseCategoryFilter]=useState('');
  const [expenseFrequency,setExpenseFrequency]=useState<RecurringExpense['frequency']|null>(null);
  const [expenseStart,setExpenseStart]=useState('');
  const [parkedSales,setParkedSales]=useState<ParkedSale[]>([]);
  const [supplierRfqs,setSupplierRfqs]=useState<SupplierRfq[]>([]);
  const [purchases,setPurchases]=useState<Purchase[]>([]);
  const [supplierOrders,setSupplierOrders]=useState<SupplierOrder[]>([]); const [expenses,setExpenses]=useState<Expense[]>([]); const [suppliers,setSuppliers]=useState<Supplier[]>([]); const [editingSupplierId,setEditingSupplierId]=useState<number|null>(null);
  const [quotes,setQuotes]=useState<Quote[]>([]); const [payments,setPayments]=useState<Payment[]>([]); const [documents,setDocuments]=useState<CommercialDocument[]>([]);
  const [projects,setProjects]=useState<ProjectRecord[]>([]);
  const [salesReturns,setSalesReturns]=useState<SalesReturnRecord[]>([]);
  const [supplierPayments,setSupplierPayments]=useState<SupplierAccountPayment[]>([]);
  const [cashAccount,setCashAccount]=useState<CashAccount>({...EMPTY_CASH_ACCOUNT,manualEntries:[]});
  const [bankAccounts,setBankAccounts]=useState<BankAccount[]>([]); const [bankTransfers,setBankTransfers]=useState<BankTransfer[]>([]); const [bankStatementLines,setBankStatementLines]=useState<BankStatementLine[]>([]); const [confirmedBankStatementLineIds,setConfirmedBankStatementLineIds]=useState<string[]>([]); const [bankReconciliationHistory,setBankReconciliationHistory]=useState<BankReconciliationRecord[]>([]); const [bankStatementBusy,setBankStatementBusy]=useState(false); const [bankStatementClosingBalance,setBankStatementClosingBalance]=useState('');
  const [editingBankAccountId,setEditingBankAccountId]=useState<string|null>(null);
  const [quoteProduct,setQuoteProduct]=useState(''); const [quoteCustomer,setQuoteCustomer]=useState(''); const [quoteQty,setQuoteQty]=useState('1');
  const [paymentCustomer,setPaymentCustomer]=useState(''); const [paymentDocument,setPaymentDocument]=useState(''); const [paymentAmount,setPaymentAmount]=useState(''); const [paymentMethod,setPaymentMethod]=useState('نقداً'); const [paymentNote,setPaymentNote]=useState(''); const [paymentBankAccountId,setPaymentBankAccountId]=useState(''); const [paymentChequeReference,setPaymentChequeReference]=useState('');
  const [supplierName,setSupplierName]=useState(''); const [supplierPhone,setSupplierPhone]=useState(''); const [supplierAddress,setSupplierAddress]=useState(''); const [supplierIce,setSupplierIce]=useState(''); const [supplierRc,setSupplierRc]=useState(''); const [supplierIf,setSupplierIf]=useState(''); const [supplierCreditLimit,setSupplierCreditLimit]=useState(''); const [supplierPaymentDays,setSupplierPaymentDays]=useState(''); const [supplierOpeningBalance,setSupplierOpeningBalance]=useState(''); const [purchaseProduct,setPurchaseProduct]=useState(''); const [purchaseSupplier,setPurchaseSupplier]=useState(''); const [purchaseQty,setPurchaseQty]=useState('1'); const [purchaseCost,setPurchaseCost]=useState(''); const [purchasePaidNow,setPurchasePaidNow]=useState('0'); const [purchasePaidMethod,setPurchasePaidMethod]=useState<'نقداً'|'بطاقة'|'تحويل'>('نقداً'); const [purchaseBankAccountId,setPurchaseBankAccountId]=useState(''); const [supplierPaymentPurchaseId,setSupplierPaymentPurchaseId]=useState<number|null>(null); const [supplierPaymentOpeningSupplierId,setSupplierPaymentOpeningSupplierId]=useState<number|null>(null); const [supplierPaymentAmount,setSupplierPaymentAmount]=useState(''); const [supplierPaymentMethod,setSupplierPaymentMethod]=useState<'نقداً'|'تحويل'|'شيك'>('نقداً'); const [supplierPaymentReference,setSupplierPaymentReference]=useState(''); const [supplierPaymentBankAccountId,setSupplierPaymentBankAccountId]=useState(''); const [expenseTitle,setExpenseTitle]=useState(''); const [expenseAmount,setExpenseAmount]=useState(''); const [expensePaymentMethod,setExpensePaymentMethod]=useState<'نقداً'|'بطاقة'|'تحويل'>('نقداً'); const [expenseBankAccountId,setExpenseBankAccountId]=useState('');
  const [openingCashAmount,setOpeningCashAmount]=useState(''); const [cashEntryAmount,setCashEntryAmount]=useState(''); const [cashEntryDescription,setCashEntryDescription]=useState(''); const [cashEntryDirection,setCashEntryDirection]=useState<'in'|'out'>('in');
  const [bankName,setBankName]=useState(''); const [bankOpeningAmount,setBankOpeningAmount]=useState(''); const [bankTransferAccountId,setBankTransferAccountId]=useState(''); const [bankTransferAmount,setBankTransferAmount]=useState(''); const [bankTransferDescription,setBankTransferDescription]=useState(''); const [bankTransferDirection,setBankTransferDirection]=useState<'cash_to_bank'|'bank_to_cash'>('cash_to_bank');
  const [loaded,setLoaded]=useState(false); const [storageReady,setStorageReady]=useState(false); const [backupText,setBackupText]=useState(''); const [backupBusy,setBackupBusy]=useState(false);
  const [productBulkText,setProductBulkText]=useState('');
  const [name,setName]=useState(''); const [price,setPrice]=useState(''); const [costPrice,setCostPrice]=useState(''); const [qty,setQty]=useState(''); const [productReference,setProductReference]=useState(''); const [productBarcode,setProductBarcode]=useState(''); const [productCategory,setProductCategory]=useState(''); const [productBrand,setProductBrand]=useState(''); const [productUnit,setProductUnit]=useState(''); const [productVariant,setProductVariant]=useState(''); const [editingProductId,setEditingProductId]=useState<number|null>(null);
  const [customer,setCustomer]=useState(''); const [customerPhone,setCustomerPhone]=useState(''); const [customerAddress,setCustomerAddress]=useState(''); const [customerIce,setCustomerIce]=useState(''); const [customerRc,setCustomerRc]=useState(''); const [customerIf,setCustomerIf]=useState(''); const [customerCreditLimit,setCustomerCreditLimit]=useState(''); const [customerPaymentDays,setCustomerPaymentDays]=useState(''); const [customerOpeningBalance,setCustomerOpeningBalance]=useState('');
  const [saleProduct,setSaleProduct]=useState(''); const [saleCustomer,setSaleCustomer]=useState(''); const [saleQty,setSaleQty]=useState('1');
  const [salePaymentMethod,setSalePaymentMethod]=useState<'نقداً'|'بطاقة'|'تحويل'>('نقداً'); const [saleBankAccountId,setSaleBankAccountId]=useState('');
  useEffect(()=>{(async()=>{try{const d=await readAppData({language:'AR' as 'AR'|'FR',companyProfile:EMPTY_COMPANY_PROFILE,products:[],stockMovements:[],warehouses:[{...DEFAULT_WAREHOUSE}],activeWarehouseId:'main',customers:[],sales:[],purchases:[],supplierOrders:[],supplierRfqs:[],parkedSales:[],contactInteractions:[],expenseSchedules:[],expenses:[],suppliers:[],quotes:[],payments:[],documents:[],projects:[],salesReturns:[],supplierPayments:[],cashAccount:EMPTY_CASH_ACCOUNT,bankAccounts:[],bankTransfers:[],bankStatementLines:[],confirmedBankStatementLineIds:[],bankReconciliationHistory:[]});setLanguage(d.language==='FR'?'FR':'AR');setCompanyProfile(normalizeCompanyProfile(d.companyProfile));const restoredWarehouses=normalizeWarehouses(d.warehouses);const restoredActiveWarehouse=selectActiveWarehouse(restoredWarehouses,d.activeWarehouseId);setWarehouses(restoredWarehouses);setActiveWarehouseId(restoredActiveWarehouse);setProducts(Array.isArray(d.products)?d.products as Product[]:[]);setStockMovements(Array.isArray(d.stockMovements)?d.stockMovements as StockMovement[]:(Array.isArray(d.products)?(d.products as Product[]).filter(p=>p.qty>0).map(p=>({id:'opening-migration-'+p.id,productId:String(p.id),warehouseId:restoredActiveWarehouse,kind:'opening' as const,quantity:p.qty,unitCost:p.costPrice||0,createdAt:new Date().toISOString(),note:'رصيد افتتاحي مرحّل من النسخة السابقة'})):[]));setCustomers(Array.isArray(d.customers)?d.customers as Customer[]:[]);setSales(Array.isArray(d.sales)?d.sales as Sale[]:[]);setPurchases(Array.isArray(d.purchases)?(d.purchases as Purchase[]).map(p=>({...p,paidAmount:normalizePurchasePaidAmount(p.total,p.paidAmount)})):[]);setSupplierOrders(Array.isArray(d.supplierOrders)?d.supplierOrders as SupplierOrder[]:[]);setSupplierRfqs(normalizeSupplierRfqs(d.supplierRfqs));setParkedSales(normalizeParkedSales(d.parkedSales));setContactInteractions(normalizeContactInteractions(d.contactInteractions));setExpenseSchedules(normalizeRecurringExpenses(d.expenseSchedules));setExpenses(Array.isArray(d.expenses)?d.expenses as Expense[]:[]);setSuppliers(Array.isArray(d.suppliers)?d.suppliers as Supplier[]:[]);setQuotes(Array.isArray(d.quotes)?d.quotes as Quote[]:[]);setPayments(Array.isArray(d.payments)?d.payments as Payment[]:[]);setDocuments(Array.isArray(d.documents)?d.documents as CommercialDocument[]:[]);setProjects(normalizeProjects(d.projects));setSalesReturns(normalizeSalesReturns(d.salesReturns));setSupplierPayments(normalizeSupplierPayments(d.supplierPayments));setCashAccount(normalizeCashAccount(d.cashAccount));const normalizedBanks=normalizeBankAccounts(d.bankAccounts);setBankAccounts(normalizedBanks);setBankTransfers(normalizeBankTransfers(d.bankTransfers,normalizedBanks));setBankStatementLines(normalizeBankStatementLines(d.bankStatementLines,normalizedBanks));setConfirmedBankStatementLineIds(Array.isArray(d.confirmedBankStatementLineIds)?(d.confirmedBankStatementLineIds as unknown[]).filter((id):id is string=>typeof id==='string'):[]);setBankReconciliationHistory(normalizeBankReconciliationHistory(d.bankReconciliationHistory,normalizedBanks));setStorageReady(true);}catch(e){Alert.alert(tr('تنبيه'),e instanceof Error?tr(e.message):tr('تعذر تحميل البيانات المحفوظة.'));}finally{setLoaded(true);}})();},[]);
  useEffect(()=>{if(loaded&&storageReady){writeAppData({language,companyProfile,products,stockMovements,warehouses,activeWarehouseId,customers,sales,purchases,supplierOrders,supplierRfqs,parkedSales,contactInteractions,expenseSchedules,expenses,suppliers,quotes,payments,documents,projects,salesReturns,supplierPayments,cashAccount,bankAccounts,bankTransfers,bankStatementLines,confirmedBankStatementLineIds,bankReconciliationHistory}).catch(()=>Alert.alert(tr('خطأ'),tr('ما قدرناش نحفظو البيانات.')));}},[language,companyProfile,products,stockMovements,warehouses,activeWarehouseId,customers,sales,purchases,supplierOrders,supplierRfqs,parkedSales,contactInteractions,expenseSchedules,expenses,suppliers,quotes,payments,documents,projects,salesReturns,supplierPayments,cashAccount,bankAccounts,bankTransfers,bankStatementLines,confirmedBankStatementLineIds,bankReconciliationHistory,loaded,storageReady]);
  const addWarehouse=()=>{const nameValue=warehouseName.trim();const warehouse:Warehouse={id:'wh-'+Date.now(),name:nameValue,address:warehouseAddress.trim()||undefined,active:true};const errors=validateWarehouse(warehouse,warehouses);if(errors.length){Alert.alert(tr('تعذر إضافة المخزن'),tr(errors[0]));return;}setWarehouses(current=>[...current,warehouse]);setActiveWarehouseId(warehouse.id);setWarehouseName('');setWarehouseAddress('');Alert.alert(tr('تمت إضافة المخزن'),warehouse.name);};
  const changeWarehouseStatus=(warehouse:Warehouse)=>{
    try{
      const next=setWarehouseActive(warehouses,warehouse.id,!warehouse.active,stockMovements);
      setWarehouses(next);
      const nextActive=selectActiveWarehouse(next,activeWarehouseId);
      if(nextActive!==activeWarehouseId||transferTargetId===warehouse.id){
        setActiveWarehouseId(nextActive);
        setStockCountInputs({});
        setTransferTargetId('');
        setTransferProductId('');
      }
    }catch(error){
      Alert.alert(tr('تعذر تغيير حالة المخزن'),tr(error instanceof Error?error.message:'راجع المعلومات.'));
    }
  };
  const addWarehouseTransfer=()=>{try{const quantity=Number(transferQuantity.replace(',','.'));if(!transferProductId||!transferTargetId||!Number.isFinite(quantity)){throw new Error('اختار المنتج والمخزن المستهدف والكمية.');}const next=transferStock({id:'transfer-'+Date.now(),productId:transferProductId,fromWarehouseId:activeWarehouseId,toWarehouseId:transferTargetId,quantity,createdAt:new Date().toISOString()},stockMovements);setStockMovements(next);setTransferQuantity('1');Alert.alert(tr('تم التحويل'),tr('تسجل تحويل المخزون بنجاح.'));}catch(error){Alert.alert(tr('تعذر تحويل المخزون'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}};
  const clearImageSearch=()=>{setImageSearchActive(false);setImageSearchPreview(null);setImageSearchMatches([]);};
  const searchProductsByImage=async()=>{
    if(!products.some(product=>productPhotos(product).length>0)){Alert.alert(tr('البحث بالصورة'),tr('ما كايناش صور المنتجات. زيد صورة لكل منتج ثم عاود البحث.'));return;}
    try{
      const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
      if(!permission.granted){Alert.alert(tr('إذن الصور مطلوب'),tr('سمح للتطبيق بالوصول للصور لاختيار صورة المنتج.'));return;}
      const selected=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.55,base64:true});
      if(selected.canceled)return;
      const asset=selected.assets[0];
      if(!asset.base64){Alert.alert(tr('تعذر تحميل الصورة'),tr('اختار صورة أخرى.'));return;}
      setImageSearchBusy(true);
      await new Promise(resolve=>setTimeout(resolve,20));
      const queryData='data:image/jpeg;base64,'+asset.base64;
      setProductSearch('');setImageSearchPreview(queryData);setImageSearchMatches([]);setImageSearchActive(true);
      const queryFingerprint=fingerprintJpegDataUri(queryData);
      const candidates:Array<{item:Product;fingerprint:string}>=[];
      const photos=products.flatMap(product=>productPhotos(product).map((photo,index)=>({product,photo,key:product.id+':'+index})));
      for(let index=0;index<photos.length;index++){
        const {product,photo,key}=photos[index];
        try{
          const cached=imageFingerprintCache.current.get(key);
          const fingerprint=cached?.photo===photo?cached.fingerprint:fingerprintJpegDataUri(photo);
          if(cached?.photo!==photo)imageFingerprintCache.current.set(key,{photo,fingerprint});
          candidates.push({item:product,fingerprint});
        }catch{}
        if(index%4===3)await new Promise(resolve=>setTimeout(resolve,0));
      }
      const matches=rankUniqueProductImageMatches(queryFingerprint,candidates,14,20);
      setImageSearchMatches(matches.map(match=>({id:match.item.id,distance:match.distance})));
    }catch(error){Alert.alert(tr('تعذر تحميل الصورة'),error instanceof Error?tr(error.message):tr('اختار صورة أخرى.'));}
    finally{setImageSearchBusy(false);}
  };
  const addProject=(input:{name:string;customerName:string;budget:number;targetDate:string})=>{try{const project=createProject(input,Date.now());setProjects(current=>[project,...current]);Alert.alert(tr('تمت إضافة المشروع'),project.name);}catch(error){Alert.alert(tr('تعذر إضافة المشروع'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}};
  const changeProjectStatus=(projectId:number,status:ProjectStatus)=>setProjects(current=>current.map(project=>project.id===projectId?{...project,status}:project));
  const addTaskToProject=(projectId:number,task:{title:string;dueDate?:string;priority:ProjectTaskPriority})=>{try{setProjects(current=>current.map(project=>project.id===projectId?addProjectTask(project,task.title,Date.now(),{dueDate:task.dueDate,priority:task.priority}):project));}catch(error){Alert.alert(tr('تعذر إضافة المهمة'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}};
  const toggleProjectTask=(projectId:number,taskId:number,done:boolean)=>setProjects(current=>current.map(project=>project.id===projectId?setProjectTaskDone(project,taskId,done):project));
  const addProjectExpense=(projectId:number,title:string,amount:number)=>setExpenses(current=>[{id:Date.now(),projectId,title:title.trim(),amount,paymentMethod:'نقداً',date:new Date().toLocaleDateString('fr-MA')},...current]);
  const addSalesReturn=(input:{sale:SaleForReturn;quantity:number;reason:string;restock:boolean}):boolean=>{
    const matches=input.sale.productId?products.filter(product=>product.id===input.sale.productId):products.filter(product=>product.name===input.sale.productName);
    const product=matches.length===1?matches[0]:undefined;
    if(input.restock&&!product){Alert.alert(tr('تعذر تسجيل المرتجع'),tr('المنتج الأصلي غير محدد بوضوح؛ سجل المرتجع بلا إرجاع للمخزون.'));return false;}
    try{
      const item=createSalesReturn({sale:input.sale,quantity:input.quantity,existingReturns:salesReturns,id:Date.now(),date:new Date().toLocaleDateString('fr-MA'),reason:input.reason,restock:input.restock,productId:product?.id});
      if(item.restocked&&!warehouses.some(warehouse=>warehouse.id===item.warehouseId&&warehouse.active)){
        throw new Error('فعّل مخزن البيع قبل إرجاع المنتج للمخزون.');
      }
      const eligibleInvoices=documents.filter(document=>document.type==='invoice'&&document.customerName===item.customerName);
      const credit=allocateCreditNoteAcrossInvoices(eligibleInvoices.map(document=>({id:document.id,total:document.total,paidCentimes:document.paidCentimes,creditedCentimes:document.creditedCentimes,status:document.status})),Math.round(item.total*100),item.documentId);
      if(credit.allocations.length){setDocuments(current=>current.map(document=>{const allocation=credit.allocations.find(value=>value.invoiceId===document.id);return allocation?{...document,creditedCentimes:allocation.creditedCentimes,status:allocation.status}:document;}));}
      const recordedReturn={...item,invoiceAllocations:credit.allocations.map(value=>({documentId:value.invoiceId,creditedCentimes:value.creditedCentimes,allocatedCentimes:value.allocatedCentimes,status:value.status})),unappliedCentimes:credit.unappliedCentimes};
      setSalesReturns(current=>[recordedReturn,...current]);
      if(item.restocked&&product){const movement={id:'return-'+item.id,productId:String(product.id),warehouseId:item.warehouseId,kind:'return_in' as const,quantity:item.qty,createdAt:new Date().toISOString(),reference:item.number,note:'إرجاع منتج من مرتجع بيع'};const next=[...stockMovements,movement];setStockMovements(next);setProducts(current=>current.map(currentProduct=>currentProduct.id===product.id?{...currentProduct,qty:warehouses.reduce((sum,warehouse)=>sum+warehouseStock(next,String(product.id),warehouse.id),0)}:currentProduct));}
      Alert.alert(tr('تم تسجيل المرتجع'),item.number+' • '+item.total.toFixed(2)+' DH'+(credit.unappliedCentimes?` • ${tr('رصيد لصالح الزبون:')} ${(credit.unappliedCentimes/100).toFixed(2)} DH`:''));return true;
    }catch(error){Alert.alert(tr('تعذر تسجيل المرتجع'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));return false;}
  };
  const requestCustomerRefund=(item:SalesReturnRecord,amount:number)=>Alert.alert(tr('تأكيد الرد النقدي'),`${tr('رد نقدي')}: ${amount.toFixed(2)} DH\n${tr('رصيد لصالح الزبون:')} ${((item.unappliedCentimes||0)/100).toFixed(2)} DH`,[{text:tr('إلغاء'),style:'cancel'},{text:tr('تأكيد'),style:'destructive',onPress:()=>{try{const updated=recordCustomerRefund(item,amount,Date.now(),new Date().toLocaleDateString('fr-MA'));setSalesReturns(current=>current.map(value=>value.id===item.id?updated:value));Alert.alert(tr('تم رد المبلغ'),`${amount.toFixed(2)} DH`);}catch(error){Alert.alert(tr('تعذر تسجيل المرتجع'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}}}]);
  const exportSalesReturnPdf=(item:SalesReturnRecord)=>exportPdf((language==='FR'?'Avoir ':'إشعار دائن ')+item.number,item.customerName,[tr('تاريخ المرتجع:')+' '+item.date,tr('مرجع البيع:')+' '+item.saleId,item.productName+' × '+item.qty,tr('سبب المرتجع')+': '+(item.reason||tr('بدون سبب')),tr(item.restocked?'عاد للمخزون':'لم يعد للمخزون'),tr('المخصوم من دين الفاتورة:')+' '+((item.invoiceAllocations||[]).reduce((sum,allocation)=>sum+allocation.allocatedCentimes,0)/100).toFixed(2)+' DH',...(item.refunds||[]).map(refund=>`${tr('رد نقدي')}: ${(refund.amountCentimes/100).toFixed(2)} DH • ${refund.date}`),tr('رصيد لصالح الزبون:')+' '+((item.unappliedCentimes||0)/100).toFixed(2)+' DH'],item.total);
  const stockValue=useMemo(()=>products.reduce((a,p)=>a+p.price*p.qty,0),[products]);
  const potentialStockProfit=useMemo(()=>products.reduce((sum,p)=>sum+(p.price-(p.costPrice||0))*p.qty,0),[products]);
  const salesReturnTotal=useMemo(()=>salesReturns.reduce((sum,item)=>sum+item.total,0),[salesReturns]);
  const salesTotal=useMemo(()=>Math.max(0,sales.reduce((a,x)=>a+x.total,0)-salesReturnTotal),[sales,salesReturnTotal]);
  const purchaseTotal=useMemo(()=>purchases.reduce((a,x)=>a+x.total,0),[purchases]); const expenseTotal=useMemo(()=>expenses.reduce((a,x)=>a+x.amount,0),[expenses]);
  const profitLoss=useMemo(()=>calculateProfitLoss(sales,salesReturns,expenses),[sales,salesReturns,expenses]);
  const reportSales=appliedReportRange?filterByDateRange(sales,appliedReportRange.from,appliedReportRange.to):sales;
  const reportPurchases=appliedReportRange?filterByDateRange(purchases,appliedReportRange.from,appliedReportRange.to):purchases;
  const reportExpenses=appliedReportRange?filterByDateRange(expenses,appliedReportRange.from,appliedReportRange.to):expenses;
  const reportReturns=appliedReportRange?filterByDateRange(salesReturns,appliedReportRange.from,appliedReportRange.to):salesReturns;
  const reportSalesTotal=Math.max(0,reportSales.reduce((sum,item)=>sum+item.total,0)-reportReturns.reduce((sum,item)=>sum+item.total,0));
  const reportPurchaseTotal=reportPurchases.reduce((sum,item)=>sum+item.total,0);
  const reportExpenseTotal=reportExpenses.reduce((sum,item)=>sum+item.amount,0);
  const reportProfitLoss=calculateProfitLoss(reportSales,reportReturns,reportExpenses);
  const applyReportRange=()=>{const errors=validateDateRange(reportStart,reportEnd);if(errors.length){Alert.alert(tr('تاريخ غير صالح'),tr(errors[0]));return;}setAppliedReportRange(reportStart.trim()||reportEnd.trim()?{from:reportStart,to:reportEnd}:null);};
  const customerBalances=useMemo(()=>calculateCustomerBalances(documents,salesReturns.map(item=>({customerName:item.customerName,unappliedCentimes:item.unappliedCentimes??0})),customers.map(item=>({customerName:item.name,amountCentimes:item.openingBalanceCentimes||0})),payments.filter(item=>(item.openingBalanceAppliedCentimes||0)>0).map(item=>({customerName:item.customerName,amountCentimes:item.openingBalanceAppliedCentimes||0}))),[documents,salesReturns,customers,payments]);
  const supplierBalances=useMemo(()=>supplierAccountBalances(purchases.map(item=>({...item,paidAmount:normalizePurchasePaidAmount(item.total,item.paidAmount)})),supplierPayments,suppliers.map(item=>({supplierName:item.name,amountCentimes:item.openingBalanceCentimes||0}))),[purchases,supplierPayments,suppliers]);
  const supplierOutstandingTotal=useMemo(()=>supplierBalances.reduce((sum,item)=>sum+item.outstanding,0),[supplierBalances]);
  const localToday=new Date();const todayIso=`${localToday.getFullYear()}-${String(localToday.getMonth()+1).padStart(2,'0')}-${String(localToday.getDate()).padStart(2,'0')}`;
  const overdueInvoices=useMemo(()=>documents.filter(item=>item.type==='invoice').flatMap(item=>{const dueCentimes=Math.max(0,Math.round(item.total*100)-(item.paidCentimes||0)-(item.creditedCentimes||0));if(!dueCentimes)return[];const customer=customers.find(contact=>contact.name===item.customerName);const dueDate=tryCalculateDueDate(item.date,item.paymentDelayDays??customer?.paymentDelayDays);return dueDate&&isPastDue(dueDate,todayIso)?[{id:item.id,name:item.customerName,number:item.number,dueDate,amountCentimes:dueCentimes}]:[];}),[documents,customers,todayIso]);
  const overduePurchases=useMemo(()=>purchases.flatMap(item=>{const due=purchaseOutstanding({...item,paidAmount:normalizePurchasePaidAmount(item.total,item.paidAmount)},supplierPayments);if(!due)return[];const supplier=suppliers.find(contact=>contact.name===item.supplierName);const dueDate=tryCalculateDueDate(item.supplierInvoice?.date??item.date,item.paymentDelayDays??supplier?.paymentDelayDays);return dueDate&&isPastDue(dueDate,todayIso)?[{id:item.id,name:item.supplierName,dueDate,amount:due}]:[];}),[purchases,supplierPayments,suppliers,todayIso]);
  const bankOutflows=useMemo(()=>[...purchases.filter(item=>(item.paidAmount||0)>0).map(item=>({id:item.id,bankAccountId:item.bankAccountId,method:item.paymentMethod||'',amount:item.paidAmount||0,date:item.date,supplierName:item.supplierName})),...expenses.map(item=>({id:item.id,bankAccountId:item.bankAccountId,method:item.paymentMethod||'',amount:item.amount,date:item.date}))],[purchases,expenses]);
  const bankLedgerEntries=useMemo<BankLedgerEntry[]>(()=>[
    ...payments.filter(item=>item.bankAccountId&&(item.method==='تحويل'||item.method==='بطاقة')).map(item=>({id:`customer-payment-${item.id}`,bankAccountId:item.bankAccountId!,date:item.date,amountCentimes:Math.round(item.amount*100)})),
    ...supplierPayments.filter(item=>item.bankAccountId).map(item=>({id:`supplier-payment-${item.id}`,bankAccountId:item.bankAccountId!,date:item.date,amountCentimes:-Math.round(item.amount*100)})),
    ...bankOutflows.filter(item=>item.bankAccountId&&(item.method==='تحويل'||item.method==='بطاقة')).map(item=>({id:`bank-outflow-${item.id}-${item.date}`,bankAccountId:item.bankAccountId!,date:item.date,amountCentimes:-Math.round(item.amount*100)})),
    ...bankTransfers.map(item=>({id:item.id,bankAccountId:item.bankAccountId,date:item.date,amountCentimes:item.direction==='cash_to_bank'?item.amountCentimes:-item.amountCentimes}))
  ],[payments,supplierPayments,bankOutflows,bankTransfers]);
  const selectedBankAccount=bankAccounts.find(account=>account.id===bankTransferAccountId);
  const selectedStatementLines=bankStatementLines.filter(line=>line.bankAccountId===bankTransferAccountId);
  const selectedStatementMatches=useMemo(()=>matchBankStatementLines(selectedStatementLines,bankLedgerEntries),[selectedStatementLines,bankLedgerEntries]);
  const selectedReconciliation=selectedBankAccount?reconcileBankStatement(selectedBankAccount,selectedStatementLines,bankLedgerEntries,selectedStatementMatches):undefined;
  const typedBankClosing=Number(bankStatementClosingBalance.replace(',','.'));
  const displayedBankClosingCentimes=selectedReconciliation?.reportedBalanceCentimes??(bankStatementClosingBalance.trim()&&Number.isFinite(typedBankClosing)?Math.round(typedBankClosing*100):undefined);
  const selectedStatementHistory=bankReconciliationHistory.filter(record=>record.bankAccountId===bankTransferAccountId);
  const selectedSupplierPaymentPurchase=purchases.find(item=>item.id===supplierPaymentPurchaseId);
  const selectedSupplierOpening=suppliers.find(item=>item.id===supplierPaymentOpeningSupplierId);
  const selectedPaymentInvoice=documents.find(item=>item.id===Number(paymentDocument)&&item.type==='invoice');
  const selectedCustomerCreditCentimes=salesReturns.filter(item=>item.customerName===customers.find(customer=>String(customer.id)===paymentCustomer)?.name).reduce((sum,item)=>sum+(item.unappliedCentimes||0),0);
  const cashSources=useMemo(()=>({payments,supplierPayments,purchases,expenses,refunds:salesReturns.flatMap(item=>(item.refunds||[]).map(refund=>({...refund,number:item.number,customerName:item.customerName}))),bankTransfers}),[payments,supplierPayments,purchases,expenses,salesReturns,bankTransfers]);
  const cashBalanceCentimes=useMemo(()=>calculateCashBalance(cashAccount,cashSources),[cashAccount,cashSources]);
  const cashRegisterRows=useMemo(()=>buildCashRegisterRows(cashAccount,cashSources),[cashAccount,cashSources]);
  const exportCashRegisterCsv=()=>exportCsvFile('HamZa-cash-register',['Date','Direction','Description','Amount DH','Source'],cashRegisterRows.map(row=>[row.date,row.direction==='in'?'In':'Out',row.description,row.amountCentimes/100,row.source]));
  const outstandingForPurchase=(item:Purchase)=>purchaseOutstanding({...item,paidAmount:normalizePurchasePaidAmount(item.total,item.paidAmount)},supplierPayments);
  const dueDateForInvoice=(item:CommercialDocument)=>tryCalculateDueDate(item.date,item.paymentDelayDays??customers.find(contact=>contact.name===item.customerName)?.paymentDelayDays);
  const dueDateForPurchase=(item:Purchase)=>tryCalculateDueDate(item.supplierInvoice?.date??item.date,item.paymentDelayDays??suppliers.find(contact=>contact.name===item.supplierName)?.paymentDelayDays);
  const balanceFor=(customerName:string)=>customerBalances.find(x=>x.customerName===customerName);
  const exportCustomerStatement=(customerName:string)=>{
    const balance=balanceFor(customerName);
    const lines=[
      ...documents.filter(item=>item.type==='invoice'&&item.customerName===customerName).map(item=>`${tr('فاتورة')} ${item.number} • ${item.date} • ${tr('المجموع')}: ${item.total.toFixed(2)} DH • ${tr('المدفوع:')} ${((item.paidCentimes||0)/100).toFixed(2)} DH • ${tr('المخصوم من دين الفاتورة:')} ${((item.creditedCentimes||0)/100).toFixed(2)} DH • ${tr('الباقي:')} ${(Math.max(0,Math.round(item.total*100)-(item.paidCentimes||0)-(item.creditedCentimes||0))/100).toFixed(2)} DH`),
      ...sales.filter(item=>item.customerName===customerName&&!item.documentId).map(item=>`${tr('بيع مباشر')} ${item.date} • ${item.productName} × ${item.qty} • ${tr('المجموع')}: ${item.total.toFixed(2)} DH`),
      ...payments.filter(item=>item.customerName===customerName).map(item=>`${tr('أداء')} ${item.date} • ${tr('المبلغ')}: ${item.amount.toFixed(2)} DH • ${tr('طريقة الأداء')}: ${tr(item.method)}${item.bankAccountId?' • '+(bankAccounts.find(account=>account.id===item.bankAccountId)?.name||item.bankAccountId):''}${item.allocations?.length?' • '+tr('موزع على الفواتير:')+' '+item.allocations.map(allocation=>`${documents.find(document=>document.id===allocation.documentId)?.number||allocation.documentId} ${(allocation.amountCentimes/100).toFixed(2)} DH`).join('، '):''}${item.reference?' • '+tr('مرجع الشيك')+': '+item.reference:''}${item.note?' • '+item.note:''}${item.openingBalanceAppliedCentimes?' • '+tr('مخصص للرصيد الافتتاحي:')+' '+(item.openingBalanceAppliedCentimes/100).toFixed(2)+' DH':''}`),
      ...salesReturns.filter(item=>item.customerName===customerName).flatMap(item=>[`${item.number} • ${item.date} • ${item.productName} × ${item.qty} • ${tr('المجموع')}: ${item.total.toFixed(2)} DH • ${tr('المخصوم من دين الفاتورة:')} ${((item.invoiceAllocations||[]).reduce((sum,allocation)=>sum+allocation.allocatedCentimes,0)/100).toFixed(2)} DH${item.unappliedCentimes?' • '+tr('رصيد لصالح الزبون:')+' '+(item.unappliedCentimes/100).toFixed(2)+' DH':''}`,...(item.refunds||[]).map(refund=>`${tr('رد نقدي')} • ${refund.date} • ${(refund.amountCentimes/100).toFixed(2)} DH`)]),
      `${tr('المتبقي على الزبون:')} ${((balance?.outstandingCentimes||0)/100).toFixed(2)} DH`,
      `${tr('الرصيد الافتتاحي:')} ${((customers.find(item=>item.name===customerName)?.openingBalanceCentimes||0)/100).toFixed(2)} DH`,
      `${tr('رصيد لصالح الزبون:')} ${((balance?.customerCreditCentimes||0)/100).toFixed(2)} DH`,
    ];
    exportPdf(language==='FR'?'Relevé client':'كشف حساب الزبون',customerName,lines,(balance?.outstandingCentimes||0)/100);
  };
  const exportSupplierStatement=(supplierName:string)=>{
    const supplierPurchases=purchases.filter(item=>item.supplierName===supplierName);
    const supplierPaymentTotal=supplierPurchases.reduce((sum,item)=>sum+supplierPurchaseTotal(item),0);
    const supplier=suppliers.find(item=>item.name===supplierName);
    const accountBalance=supplierBalances.find(item=>item.supplierName===supplierName);
    const openingDue=Math.max(0,(supplier?.openingBalanceCentimes||0)-(accountBalance?.openingBalancePaidCentimes||0))/100;
    const supplierDue=supplierPurchases.reduce((sum,item)=>sum+outstandingForPurchase(item),0)+openingDue;
    const lines=[
      `${tr('الرصيد الافتتاحي:')} ${((supplier?.openingBalanceCentimes||0)/100).toFixed(2)} DH`,
      ...supplierPayments.filter(payment=>payment.supplierName===supplierName&&payment.openingBalanceAppliedCentimes).map(payment=>`${tr('أداء من الرصيد الافتتاحي')} • ${payment.date} • ${payment.amount.toFixed(2)} DH`),
      ...supplierPurchases.flatMap(item=>[
        `${tr('شراء')} ${item.productName} • ${item.date} • ${tr('المجموع')}: ${supplierPurchaseTotal(item).toFixed(2)} DH • ${item.supplierInvoice?.number?item.supplierInvoice.number+' • ':''}${tr('المدفوع:')} ${(supplierPurchaseTotal(item)-outstandingForPurchase(item)).toFixed(2)} DH • ${tr('المتبقي:')} ${outstandingForPurchase(item).toFixed(2)} DH`,
        ...supplierPayments.filter(payment=>payment.purchaseId===item.id).map(payment=>`${tr('دفعة:')} ${payment.date} • ${payment.amount.toFixed(2)} DH • ${tr(payment.method)}${payment.bankAccountId?' • '+(bankAccounts.find(account=>account.id===payment.bankAccountId)?.name||payment.bankAccountId):''}${payment.reference?' • '+payment.reference:''}`),
      ]),
      `${tr('إجمالي المشتريات:')} ${supplierPaymentTotal.toFixed(2)} DH`,
      `${tr('الدين المتبقي:')} ${supplierDue.toFixed(2)} DH`,
    ];
    exportPdf(language==='FR'?'Relevé fournisseur':'كشف حساب المورد',supplierName,lines,supplierDue);
  };
  const receivablesTotal=useMemo(()=>customerBalances.reduce((sum,x)=>sum+x.outstandingCentimes,0)/100,[customerBalances]);
  const openInvoiceCount=useMemo(()=>documents.filter(d=>d.type==='invoice'&&(d.total*100-(d.paidCentimes||0)-(d.creditedCentimes||0))>0).length,[documents]);
  const lowStockProducts=useMemo(()=>products.filter(p=>p.qty>0&&p.qty<=5),[products]);
  const outOfStockCount=useMemo(()=>products.filter(p=>p.qty<=0).length,[products]);
  const quoteTotal=useMemo(()=>quotes.reduce((sum,q)=>sum+q.total,0),[quotes]);
  const resetProductForm=()=>{setName('');setPrice('');setCostPrice('');setQty('');setProductReference('');setProductBarcode('');setProductCategory('');setProductBrand('');setProductUnit('');setProductVariant('');setPhotoGallery([]);setEditingProductId(null);};
  const startEditProduct=(p:Product)=>{setEditingProductId(p.id);setName(p.name);setPrice(String(p.price));setCostPrice(String(p.costPrice||0));setQty(String(warehouseStock(stockMovements,String(p.id),activeWarehouseId)));setProductReference(p.reference||'');setProductBarcode(p.barcode||'');setProductCategory(p.category||'');setProductBrand(p.brand||'');setProductUnit(p.unit||'');setProductVariant(p.variant||'');setPhotoGallery(productPhotos(p));};
  const addProduct=()=>{const n=Number(price.replace(',','.'));const cost=Number((costPrice||'0').replace(',','.'));const q=Number(qty||'0');const reference=productReference.trim();const barcode=productBarcode.trim();const category=productCategory.trim();const brand=productBrand.trim();const unit=productUnit.trim();const variant=productVariant.trim();if(!name.trim()||!price.trim()||!Number.isFinite(n)||n<0||!Number.isFinite(cost)||cost<0||!Number.isFinite(q)||q<0){Alert.alert(tr('معلومات ناقصة'),tr('دخل اسم المنتج وثمن وكمية صحيحين.'));return;}const duplicate=products.find(p=>p.id!==editingProductId&&((reference&&p.reference?.toLowerCase()===reference.toLowerCase())||(barcode&&p.barcode===barcode)));if(duplicate){Alert.alert(tr('مرجع مستعمل'),tr('المرجع أو الباركود مسجل من قبل عند المنتج: ')+duplicate.name);return;}const previousProduct=editingProductId!==null?products.find(p=>p.id===editingProductId):undefined;const previousWarehouseQty=previousProduct?warehouseStock(stockMovements,String(previousProduct.id),activeWarehouseId):0;const nextTotalQty=previousProduct?previousProduct.qty+q-previousWarehouseQty:q;const details={name:name.trim(),price:n,costPrice:cost,qty:nextTotalQty,reference:reference||undefined,barcode:barcode||undefined,category:category||undefined,brand:brand||undefined,unit:unit||undefined,variant:variant||undefined,...serializeProductPhotos(photoGallery)};if(editingProductId!==null){const previous=products.find(p=>p.id===editingProductId);if(previous&&q!==previousWarehouseQty){setStockMovements(v=>[...v,{id:'product-edit-'+editingProductId+'-'+Date.now(),productId:String(editingProductId),warehouseId:activeWarehouseId,kind:'adjustment',quantity:q-previousWarehouseQty,createdAt:new Date().toISOString(),note:'تعديل كمية المنتج من بطاقة المنتج'}]);}setProducts(v=>v.map(p=>p.id===editingProductId?{...p,...details}:p));Alert.alert(tr('تم التعديل'),tr('تبدلات معلومات المنتج بنجاح.'));}else{const id=Date.now();setProducts(v=>[{id,...details},...v]);if(q>0)setStockMovements(v=>[...v,{id:'opening-'+id,productId:String(id),warehouseId:activeWarehouseId,kind:'opening',quantity:q,unitCost:cost,createdAt:new Date().toISOString(),note:'رصيد افتتاحي عند إضافة المنتج'}]);}resetProductForm();};
  const pickCompanyLogo=async()=>{try{const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();if(!permission.granted){Alert.alert(tr('إذن الصور مطلوب'),tr('سمح للتطبيق بالوصول للصور لاختيار شعار الشركة.'));return;}const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.45,base64:true});if(result.canceled)return;const asset=result.assets[0];if(!asset.base64){Alert.alert(tr('تعذر تحميل الصورة'),tr('اختار صورة أخرى.'));return;}updateCompanyProfile('logoData','data:image/jpeg;base64,'+asset.base64);}catch{Alert.alert(tr('خطأ'),tr('ما قدرناش نختارو الصورة.'));}};
  const pickProductPhoto=async()=>{if(photoGallery.length>=4){Alert.alert(tr('صور المنتج'),tr('الحد الأقصى أربع صور للمنتج.'));return;}try{const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();if(!permission.granted){Alert.alert(tr('إذن الصور مطلوب'),tr('سمح للتطبيق بالوصول للصور لاختيار صورة المنتج.'));return;}const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.55,base64:true});if(result.canceled)return;const asset=result.assets[0];if(!asset.base64){Alert.alert(tr('تعذر تحميل الصورة'),tr('اختار صورة أخرى.'));return;}setPhotoGallery(current=>appendProductPhoto(current,'data:image/jpeg;base64,'+asset.base64));}catch{Alert.alert(tr('خطأ'),tr('ما قدرناش نختارو الصورة.'));}};
  const importProductsBulk=()=>{
    const rows=productBulkText.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    if(!rows.length){Alert.alert(tr('ما كايناش بيانات'),tr('لصق لائحة المنتجات أولاً.'));return;}
    const delimiter=rows[0].includes('\t')?'\t':';';
    const parse=(line:string)=>line.split(delimiter).map(value=>value.trim().replace(/^"|"$/g,'').replace(/""/g,'"'));
    const first=parse(rows[0]).map(value=>value.toLowerCase());
    const hasHeader=first.some(value=>['name','nom','الاسم','product'].includes(value));
    const dataRows=hasHeader?rows.slice(1):rows;
    const seenRefs=new Set(products.map(p=>(p.reference||'').toLowerCase()).filter(Boolean));
    const seenBarcodes=new Set(products.map(p=>p.barcode||'').filter(Boolean));
    const imported:Product[]=[];let rejected=0;
    for(const row of dataRows){
      const values=parse(row);
      const [productName,reference,barcode,category,costText,priceText,qtyText,brand,unit,variant]=values;
      const number=(value:string|undefined)=>value===undefined||value===''?0:Number(value.replace(',','.').replace(/\s/g,''));
      const cost=number(costText),salePrice=number(priceText),quantity=number(qtyText);
      if(!productName||!priceText||!Number.isFinite(cost)||cost<0||!Number.isFinite(salePrice)||salePrice<0||!Number.isInteger(quantity)||quantity<0){rejected++;continue;}
      const ref=(reference||'').toLowerCase(),code=barcode||'';
      if((ref&&seenRefs.has(ref))||(code&&seenBarcodes.has(code))){rejected++;continue;}
      if(ref)seenRefs.add(ref);if(code)seenBarcodes.add(code);
      imported.push({id:Date.now()+imported.length,name:productName,reference:reference||undefined,barcode:barcode||undefined,category:category||undefined,brand:brand||undefined,unit:unit||undefined,variant:variant||undefined,costPrice:cost,price:salePrice,qty:quantity});
    }
    if(!imported.length){Alert.alert(tr('ما تزاد حتى منتج'),`${tr('الأسطر المرفوضة: ')}${rejected}. ${tr('راجع الصيغة والمرجع والباركود.')}`);return;}
    setProducts(current=>[...imported,...current]);setStockMovements(current=>[...current,...imported.filter(p=>p.qty>0).map(p=>({id:'opening-'+p.id,productId:String(p.id),warehouseId:activeWarehouseId,kind:'opening' as const,quantity:p.qty,unitCost:p.costPrice||0,createdAt:new Date().toISOString(),note:'رصيد افتتاحي من الاستيراد الجماعي'}))]);setProductBulkText('');
    Alert.alert(tr('تم الاستيراد'),`${tr('تزادو ')}${imported.length}${tr('منتج. الأسطر المرفوضة أو المكررة: ')}${rejected}.`);
  };
  const exportCsvFile=async(filename:string,headers:CsvCell[],rows:CsvCell[][])=>{
    try{
      const directory=FileSystem.cacheDirectory;
      if(!directory)throw new Error('cache unavailable');
      const uri=`${directory}${filename}-${Date.now()}.csv`;
      await FileSystem.writeAsStringAsync(uri,buildCsv(headers,rows),{encoding:FileSystem.EncodingType.UTF8});
      if(!await Sharing.isAvailableAsync())throw new Error('sharing unavailable');
      await Sharing.shareAsync(uri,{mimeType:'text/csv',dialogTitle:tr('مشاركة ملف CSV')});
    }catch{
      Alert.alert(tr('تعذر التصدير'),tr('ما قدرناش نشاركوا ملف CSV.'));
    }
  };
  const exportProductsCsv=()=>exportCsvFile('HamZa-products',
    ['Nom','Référence','Code-barres','Catégorie','Prix achat DH','Prix vente DH','Quantité','Marque','Unité','Modèle'],
    products.map(p=>[p.name,p.reference||'',p.barcode||'',p.category||'',p.costPrice||0,p.price,p.qty,p.brand||'',p.unit||'',p.variant||'']));
  const exportSalesCsv=()=>exportCsvFile('HamZa-sales',
    ['Date','Produit','Client','Quantité','Prix unitaire DH','Total DH'],
    sales.map(item=>[item.date,item.productName,item.customerName,item.qty,item.unitPrice,item.total]));
  const exportBusinessLedger=()=>exportCsvFile('HamZa-business-ledger',BUSINESS_LEDGER_HEADERS,
    buildBusinessLedgerRows({products,sales,returns:salesReturns,purchases,expenses,payments,supplierPayments,bankTransfers,receivables:customerBalances}));
  const addCustomer=()=>{
    if(!customer.trim()){Alert.alert(tr('معلومات ناقصة'),tr('دخل اسم الزبون.'));return;}
    let terms;let openingBalanceCentimes:number|undefined;
    try{terms=normalizeCreditTerms(customerCreditLimit,customerPaymentDays);if(editingCustomerId===null)openingBalanceCentimes=normalizeOpeningBalanceCentimes(customerOpeningBalance);}catch(error){Alert.alert(tr('معلومات غير صالحة'),error instanceof Error?tr(error.message):tr('راجع المعلومات.'));return;}
    const value={name:customer.trim(),phone:customerPhone.trim(),address:customerAddress.trim(),ice:customerIce.trim(),rc:customerRc.trim(),ifNumber:customerIf.trim(),...terms,...(openingBalanceCentimes===undefined?{}:{openingBalanceCentimes})};
    if(editingCustomerId!==null){const previous=customers.find(item=>item.id===editingCustomerId);if(previous&&previous.name!==value.name){setSales(items=>items.map(item=>item.customerName===previous.name?{...item,customerName:value.name}:item));setQuotes(items=>items.map(item=>item.customerName===previous.name?{...item,customerName:value.name}:item));setPayments(items=>items.map(item=>item.customerName===previous.name?{...item,customerName:value.name}:item));setDocuments(items=>items.map(item=>item.customerName===previous.name?{...item,customerName:value.name}:item));setProjects(items=>items.map(item=>item.customerName===previous.name?{...item,customerName:value.name}:item));setSalesReturns(items=>items.map(item=>item.customerName===previous.name?{...item,customerName:value.name}:item));}setCustomers(items=>items.map(item=>item.id===editingCustomerId?{...item,...value}:item));}
    else setCustomers(items=>[{id:Date.now(),...value},...items]);
    setEditingCustomerId(null);setCustomer('');setCustomerPhone('');setCustomerAddress('');setCustomerIce('');setCustomerRc('');setCustomerIf('');setCustomerCreditLimit('');setCustomerPaymentDays('');setCustomerOpeningBalance('');
  };
  const removeCustomer=(contact:Customer)=>{if(!canDeleteCustomer(contact.name,contact.openingBalanceCentimes,[sales,quotes,payments,documents,projects,salesReturns])){Alert.alert(tr('تعذر حذف الزبون'),tr('ما يمكنش حذف زبون عندو معاملات؛ استعمل تعديل الاسم باش يبقى كشف الحساب محفوظ.'));return;}setCustomers(items=>items.filter(item=>item.id!==contact.id));setContactInteractions(items=>items.filter(item=>item.contactType!=='customer'||item.contactId!==contact.id));};
  const removeSupplier=(contact:Supplier)=>{if(supplierOrders.some(order=>order.supplierId===contact.id)||!canDeleteSupplier(contact.name,contact.openingBalanceCentimes,[purchases,supplierPayments])){Alert.alert(tr('تعذر حذف المورد'),tr('ما يمكنش حذف مورد عندو معاملات؛ استعمل تعديل الاسم باش يبقى كشف الحساب محفوظ.'));return;}setSuppliers(items=>items.filter(item=>item.id!==contact.id));setContactInteractions(items=>items.filter(item=>item.contactType!=='supplier'||item.contactId!==contact.id));};
  const addSale=()=>{const p=products.find(x=>String(x.id)===saleProduct);const c=customers.find(x=>String(x.id)===saleCustomer);const q=Number(saleQty);if(!p||!c||!Number.isInteger(q)||q<1){Alert.alert(tr('معلومات ناقصة'),tr('اختار منتج وزبون ودخل كمية صحيحة.'));return;}const available=warehouseStock(stockMovements,String(p.id),activeWarehouseId);if(q>available){Alert.alert(tr('المخزون غير كافٍ'),`${tr('المتوفر في المخزن المحدد هو')} ${available}.`);return;}const bankAccount=salePaymentMethod==='نقداً'?undefined:bankAccounts.find(item=>item.id===saleBankAccountId);if(salePaymentMethod!=='نقداً'&&!bankAccount){Alert.alert(tr('معلومات ناقصة'),tr('اختار الحساب البنكي للتحويل.'));return;}const sale:Sale={id:Date.now(),productId:p.id,warehouseId:activeWarehouseId,productName:p.name,customerName:c.name,qty:q,unitPrice:p.price,unitCost:p.costPrice,total:q*p.price,date:new Date().toLocaleDateString('fr-MA'),paymentMethod:salePaymentMethod,...(bankAccount?{bankAccountId:bankAccount.id}:{})};setSales(v=>[sale,...v]);setPayments(current=>[{id:sale.id,customerName:c.name,amount:sale.total,method:salePaymentMethod,date:sale.date,note:'بيع مباشر',...(bankAccount?{bankAccountId:bankAccount.id}:{})},...current]);setProducts(v=>v.map(x=>x.id===p.id?{...x,qty:x.qty-q}:x));setStockMovements(v=>[...v,{id:'sale-'+sale.id,productId:String(p.id),warehouseId:activeWarehouseId,kind:'sale',quantity:q,createdAt:new Date().toISOString(),reference:String(sale.id),note:'بيع مباشر'}]);setSaleQty('1');Alert.alert(tr('تم تسجيل البيع'),`${tr('المجموع: ')}${sale.total.toFixed(2)} DH`);};
  const addSupplier=()=>{
    if(!supplierName.trim()){Alert.alert(tr('معلومات ناقصة'),tr('دخل اسم المورد.'));return;}
    let terms;
    try{terms=normalizeCreditTerms(supplierCreditLimit,supplierPaymentDays);}catch(error){Alert.alert(tr('معلومات غير صالحة'),error instanceof Error?tr(error.message):tr('راجع المعلومات.'));return;}
    const openingAmount=Number(supplierOpeningBalance.replace(',','.'));const openingCentimes=Math.round(openingAmount*100);
    if(editingSupplierId===null&&supplierOpeningBalance.trim()&&(!Number.isFinite(openingAmount)||openingAmount<0||!Number.isSafeInteger(openingCentimes))){Alert.alert(tr('معلومات غير صالحة'),tr('رصيد افتتاحي للمورد غير صالح.'));return;}
    const value={name:supplierName.trim(),phone:supplierPhone.trim(),address:supplierAddress.trim(),ice:supplierIce.trim(),rc:supplierRc.trim(),ifNumber:supplierIf.trim(),...terms,...(editingSupplierId===null?{openingBalanceCentimes:openingCentimes}: {})};
    if(editingSupplierId!==null){const previous=suppliers.find(item=>item.id===editingSupplierId);if(previous&&previous.name!==value.name){setPurchases(items=>items.map(item=>item.supplierName===previous.name?{...item,supplierName:value.name}:item));setSupplierPayments(items=>items.map(item=>item.supplierName===previous.name?{...item,supplierName:value.name}:item));}setSuppliers(items=>items.map(item=>item.id===editingSupplierId?{...item,...value}:item));}
    else setSuppliers(items=>[{id:Date.now(),...value},...items]);
    setEditingSupplierId(null);setSupplierName('');setSupplierPhone('');setSupplierAddress('');setSupplierIce('');setSupplierRc('');setSupplierIf('');setSupplierCreditLimit('');setSupplierPaymentDays('');setSupplierOpeningBalance('');
  };
  const [receivingLine,setReceivingLine]=useState<{orderId:number; productId:number}|null>(null);
  const [supplierOrderDraft,setSupplierOrderDraft]=useState<SupplierOrderLine[]>([]);
  const [receiptQuantity,setReceiptQuantity]=useState('');
  const [batchReceipt,setBatchReceipt]=useState<{orderId:number; quantities:Record<number,string>}|null>(null);
  const receiptsForOrderLine=(order:SupplierOrder,productId:number)=>
    purchases.filter(item=>item.supplierOrderId===order.id&&
      (item.supplierOrderProductId??supplierOrderLines(order)[0]?.productId)===productId);
  const remainingOrderQuantity=(order:SupplierOrder,line:SupplierOrderLine)=>Math.max(0,
    line.qty-receiptsForOrderLine(order,line.productId).reduce((sum,item)=>sum+item.qty,0));
  const resetPurchaseFields=()=>{
    setPurchaseQty('1');
    setPurchaseCost('');
    setPurchasePaidNow('0');
    setPurchaseBankAccountId('');
  };
  const readSupplierOrderLine=():SupplierOrderLine|undefined=>{
    const product=products.find(item=>item.id===Number(purchaseProduct));
    const qty=Number(purchaseQty);
    const unitCost=Number(purchaseCost.replace(',','.'));
    if(!product||!purchaseCost.trim()||!Number.isSafeInteger(qty)||qty<1||unitCost<0||
      !Number.isSafeInteger(Math.round(qty*unitCost*100))){
      Alert.alert(tr('معلومات ناقصة'),tr('راجع كمية الشراء والثمن والمبلغ المؤدى.'));
      return;
    }
    return {productId:product.id,productName:product.name,qty,unitCost};
  };
  const addSupplierOrderLine=()=>{
    const line=readSupplierOrderLine();
    if(!line)return;
    if(supplierOrderDraft.some(item=>item.productId===line.productId)){
      Alert.alert(tr('هاد المنتج راه كاين فالطلب.'));
      return;
    }
    setSupplierOrderDraft(current=>[...current,line]);
    setPurchaseProduct('');
    setPurchaseQty('1');
    setPurchaseCost('');
  };
  const saveSupplierOrder=()=>{
    const supplier=suppliers.find(item=>item.id===Number(purchaseSupplier));
    if(!supplier){Alert.alert(tr('معلومات ناقصة'),tr('دخل اسم المورد.'));return;}
    const currentLine=supplierOrderDraft.length&&purchaseProduct===''&&!purchaseCost.trim()?undefined:readSupplierOrderLine();
    if(!currentLine&&(!supplierOrderDraft.length||purchaseProduct!==''||purchaseCost.trim()))return;
    const lines=currentLine?[...supplierOrderDraft,currentLine]:supplierOrderDraft;
    if(new Set(lines.map(line=>line.productId)).size!==lines.length){
      Alert.alert(tr('هاد المنتج راه كاين فالطلب.'));
      return;
    }
    const totalCentimes=Math.round(lines.reduce((sum,line)=>sum+line.qty*line.unitCost,0)*100);
    if(!Number.isSafeInteger(totalCentimes)){
      Alert.alert(tr('معلومات ناقصة'),tr('راجع كمية الشراء والثمن والمبلغ المؤدى.'));
      return;
    }
    setSupplierOrders(current=>[{id:Date.now(),supplierId:supplier.id,date:new Date().toLocaleDateString('fr-MA'),lines},...current]);
    setSupplierOrderDraft([]);
    resetPurchaseFields();
    Alert.alert(tr('تسجل طلب الشراء.'));
  };
  const convertSupplierRfq=(supplierId:number,lines:SupplierRfqOrderLine[],requestId:number)=>{
    const existing=supplierOrders.find(order=>order.rfqId===requestId);
    if(existing)return existing.id;
    const outdated=!suppliers.some(supplier=>supplier.id===supplierId)||
      lines.some(line=>!products.some(product=>product.id===line.productId));
    if(outdated){Alert.alert(tr('تعذر إنشاء طلب المورد'),tr('راجع المورد والمنتجات.'));return;}
    const id=supplierOrders.reduce((next,order)=>Math.max(next,order.id+1),Date.now());
    setSupplierOrders(current=>[{id,rfqId:requestId,supplierId,lines,date:new Date().toLocaleDateString('fr-MA')},...current]);
    return id;
  };
  const nextPurchaseId=(now:number)=>purchases.reduce((next,item)=>Math.max(next,item.id+1),now);
  const addPurchase=(mode:'purchase'|'receipt',order?:SupplierOrder,line?:SupplierOrderLine,receivedQuantity?:number)=>{
    const p=products.find(item=>item.id===(line?.productId??Number(purchaseProduct)));
    const sup=suppliers.find(item=>item.id===(order?.supplierId??Number(purchaseSupplier)));
    const q=order?(receivedQuantity??0):Number(purchaseQty);
    const cost=line?.unitCost??Number(purchaseCost.replace(',','.'));
    const total=q*cost;
    const paid=mode==='purchase'?Number(purchasePaidNow.replace(',','.')):0;
    if(!p||!sup||!Number.isSafeInteger(q)||q<1||!Number.isFinite(cost)||cost<0||
      !Number.isSafeInteger(Math.round(total*100))||!Number.isFinite(paid)||paid<0||paid>total){
      Alert.alert(tr('معلومات ناقصة'),tr('راجع كمية الشراء والثمن والمبلغ المؤدى.'));
      return;
    }
    const date=new Date().toLocaleDateString('fr-MA');
    if(mode==='receipt'){
      if(!order||!line)return;
      const received=purchases.reduce((sum,item)=>
        item.supplierOrderId===order.id&&(item.supplierOrderProductId??supplierOrderLines(order)[0]?.productId)===line.productId?
          sum+item.qty:sum,0);
      if(q>line.qty-received){
        Alert.alert(tr('الكمية أكبر من الباقي فالطلب.'));
        return;
      }
    }
    const currentDueCentimes=Math.round((supplierBalances.find(row=>row.supplierName===sup.name)?.outstanding||0)*100);
    if(!canExtendCredit({creditLimitCentimes:sup.creditLimitCentimes},currentDueCentimes,Math.round((total-paid)*100))){
      Alert.alert(tr('تجاوز سقف الدين'),tr('هاد الشراء غادي يفوت سقف الدين المحدد للمورد.'));
      return;
    }
    const paymentMethod=order?'نقداً':purchasePaidMethod;
    const usesBank=paid>0&&(paymentMethod==='بطاقة'||paymentMethod==='تحويل');
    const bank=usesBank?bankAccounts.find(item=>item.id===purchaseBankAccountId):undefined;
    if(usesBank&&!bank){
      Alert.alert(tr('معلومات ناقصة'),tr('اختار الحساب البنكي للتحويل.'));
      return;
    }
    if(bank&&Math.round(paid*100)>calculateBankBalance(bank,bankTransfers,payments,supplierPayments,bankOutflows)){
      Alert.alert(tr('تعذر تسجيل الشراء'),tr('المبلغ أكبر من رصيد الحساب البنكي المتوفر.'));
      return;
    }
    const item:Purchase={
      id:nextPurchaseId(Date.now()),productName:p.name,supplierName:sup.name,qty:q,unitCost:cost,total,
      paidAmount:paid,paymentMethod,date,paymentDelayDays:sup.paymentDelayDays,bankAccountId:bank?.id,
      supplierOrderId:order?.id,supplierOrderProductId:line?.productId,
    };
    setPurchases(current=>[item,...current]);
    setProducts(current=>current.map(product=>product.id===p.id?{...product,qty:product.qty+q}:product));
    setStockMovements(current=>[...current,{
      id:'purchase-'+item.id,productId:String(p.id),warehouseId:activeWarehouseId,kind:'purchase',
      quantity:q,unitCost:cost,createdAt:new Date().toISOString(),
      reference:order?'BR-'+item.id:String(item.id),note:'شراء من المورد '+sup.name,
    }]);
    if(order){setReceivingLine(null);setReceiptQuantity('');}
    else resetPurchaseFields();
    Alert.alert(tr(order?'تسجل استلام طلب الشراء.':'تم تسجيل الشراء'),
      `${tr('المجموع')}: ${item.total.toFixed(2)} DH • ${tr('الباقي للمورد')}: ${(item.total-paid).toFixed(2)} DH`);
  };
  const receiveSupplierBatch=(order:SupplierOrder)=>{
    if(batchReceipt?.orderId!==order.id)return;
    const supplier=suppliers.find(item=>item.id===order.supplierId);
    const selected=supplierOrderLines(order).map(line=>({
      line, qty:Number(batchReceipt.quantities[line.productId]??0),
    }));
    if(!supplier||selected.some(({line,qty})=>!Number.isSafeInteger(qty)||qty<0||
      qty>remainingOrderQuantity(order,line)||(qty>0&&!products.some(product=>product.id===line.productId)))){
      Alert.alert(tr('تعذر استلام الطلب'),tr('راجع كميات الاستلام والمنتجات.'));
      return;
    }
    const lines=selected.filter(item=>item.qty>0);
    if(!lines.length){Alert.alert(tr('تعذر استلام الطلب'),tr('دخل كمية الاستلام لمنتج واحد على الأقل.'));return;}
    const totalCentimes=lines.reduce((sum,{line,qty})=>sum+Math.round(line.unitCost*qty*100),0);
    const currentDueCentimes=Math.round((supplierBalances.find(row=>row.supplierName===supplier.name)?.outstanding||0)*100);
    if(!canExtendCredit({creditLimitCentimes:supplier.creditLimitCentimes},currentDueCentimes,totalCentimes)){
      Alert.alert(tr('تجاوز سقف الدين'),tr('هاد الشراء غادي يفوت سقف الدين المحدد للمورد.'));
      return;
    }
    const now=new Date();
    const groupId=nextPurchaseId(now.getTime());
    const receivedPurchases:Purchase[]=lines.map(({line,qty},index)=>({
      id:groupId+index,supplierOrderId:order.id,supplierOrderProductId:line.productId,receiptGroupId:groupId,
      productName:products.find(item=>item.id===line.productId)?.name||line.productName,
      supplierName:supplier.name,qty,unitCost:line.unitCost,total:Math.round(qty*line.unitCost*100)/100,
      paidAmount:0,paymentMethod:'نقداً',date:now.toLocaleDateString('fr-MA'),paymentDelayDays:supplier.paymentDelayDays,
    }));
    const quantities=new Map(lines.map(({line,qty})=>[line.productId,qty]));
    setPurchases(current=>[...receivedPurchases,...current]);
    setProducts(current=>current.map(product=>{
      const quantity=quantities.get(product.id);
      return quantity?{...product,qty:product.qty+quantity}:product;
    }));
    setStockMovements(current=>[...current,...receivedPurchases.map(item=>({
      id:'purchase-'+item.id,productId:String(item.supplierOrderProductId),warehouseId:activeWarehouseId,
      kind:'purchase' as const,quantity:item.qty,unitCost:item.unitCost,createdAt:now.toISOString(),
      reference:'BR-'+groupId,note:'شراء من المورد '+supplier.name,
    }))]);
    setBatchReceipt(null);
    Alert.alert(tr('تسجل استلام طلب الشراء.'),'BR-'+groupId);
  };
  const [supplierInvoiceDraft,setSupplierInvoiceDraft]=useState<{receiptId:number;number:string;date:string;total:string}|null>(null);
  const saveSupplierInvoice=()=>{
    if(!supplierInvoiceDraft)return;
    try{
      const totalCentimes=parseSupplierInvoiceTotal(supplierInvoiceDraft.total);
      const next=reconcileSupplierInvoice(purchases,supplierPayments,{...supplierInvoiceDraft,totalCentimes});
      setPurchases(next);
      setSupplierInvoiceDraft(null);
      Alert.alert(tr('تسجلات فاتورة المورد.'));
    }catch(error){
      Alert.alert(tr('تعذر تسجيل فاتورة المورد'),error instanceof Error?tr(error.message):tr('راجع المعلومات.'));
    }
  };
  const supplierInvoiceFields=(receipt:Purchase)=>{
    const receiptId=receipt.receiptGroupId??receipt.id;
    const invoice=receipt.supplierInvoice;
    const draft=supplierInvoiceDraft;
    const gross=purchases.filter(row=>(row.receiptGroupId??row.id)===receiptId).reduce((sum,row)=>sum+row.total,0);
    if(draft?.receiptId===receiptId)return <View style={s.choice}>
      <TextInput testID="supplier-invoice-number" value={draft.number} style={s.input}
        placeholder={tr('رقم فاتورة المورد')} placeholderTextColor="#888"
        onChangeText={number=>setSupplierInvoiceDraft({...draft,number})}/>
      <TextInput testID="supplier-invoice-date" value={draft.date} style={s.input}
        placeholder={tr('تاريخ الفاتورة YYYY-MM-DD')} placeholderTextColor="#888"
        onChangeText={date=>setSupplierInvoiceDraft({...draft,date})}/>
      <TextInput testID="supplier-invoice-total" value={draft.total} style={s.input}
        keyboardType="decimal-pad" placeholder={tr('مبلغ فاتورة المورد (DH)')} placeholderTextColor="#888"
        onChangeText={total=>setSupplierInvoiceDraft({...draft,total})}/>
      <Text style={s.itemSub}>{tr('مجموع سند الاستلام')} · {gross.toFixed(2)} DH</Text>
      <Pressable testID="supplier-invoice-save" style={s.action} onPress={saveSupplierInvoice}>
        <Text style={s.actionText}>{tr('حفظ فاتورة المورد')}</Text>
      </Pressable>
      <Pressable style={s.choice} onPress={()=>setSupplierInvoiceDraft(null)}><Text style={s.gold}>{tr('إلغاء')}</Text></Pressable>
    </View>;
    return <Pressable testID={receipt.receiptGroupId===undefined?'supplier-invoice-open':'grouped-supplier-invoice-open'} style={s.choice}
      onPress={()=>setSupplierInvoiceDraft({receiptId,number:invoice?.number||'',date:invoice?.date||'',total:invoice?.totalCentimes===undefined?gross.toFixed(2):(invoice.totalCentimes/100).toFixed(2)})}>
      <Text style={s.gold}>{tr('فاتورة المورد')}{invoice?' · '+invoice.number+' · '+invoice.date:''}{invoice?.totalCentimes!==undefined?' · '+(invoice.totalCentimes/100).toFixed(2)+' DH':''}</Text>
    </Pressable>;
  };
  const addSupplierPayment=()=>{const purchase=purchases.find(item=>item.id===supplierPaymentPurchaseId);const openingSupplier=suppliers.find(item=>item.id===supplierPaymentOpeningSupplierId);const amount=Number(supplierPaymentAmount.replace(',','.'));try{if(supplierPaymentMethod==='تحويل'){const bank=bankAccounts.find(item=>item.id===supplierPaymentBankAccountId);if(!bank)throw new Error('اختار الحساب البنكي للتحويل.');if(Math.round(amount*100)>calculateBankBalance(bank,bankTransfers,payments,supplierPayments,bankOutflows))throw new Error('المبلغ أكبر من رصيد الحساب البنكي المتوفر.');}let item:SupplierAccountPayment;if(openingSupplier){const balance=supplierBalances.find(row=>row.supplierName===openingSupplier.name);const remaining=Math.max(0,(openingSupplier.openingBalanceCentimes||0)-(balance?.openingBalancePaidCentimes||0));item=recordSupplierOpeningPayment({supplierName:openingSupplier.name,remainingCentimes:remaining,amount,id:Date.now(),date:new Date().toLocaleDateString('fr-MA'),method:supplierPaymentMethod,reference:supplierPaymentReference,bankAccountId:supplierPaymentBankAccountId});}else{if(!purchase)throw new Error('اختار عملية شراء.');item=recordSupplierPayment({purchase:{...purchase,paidAmount:normalizePurchasePaidAmount(purchase.total,purchase.paidAmount)},payments:supplierPayments,amount,id:Date.now(),date:new Date().toLocaleDateString('fr-MA'),method:supplierPaymentMethod,reference:supplierPaymentReference,bankAccountId:supplierPaymentBankAccountId});}setSupplierPayments(current=>[item,...current]);setSupplierPaymentPurchaseId(null);setSupplierPaymentOpeningSupplierId(null);setSupplierPaymentAmount('');setSupplierPaymentReference('');setSupplierPaymentBankAccountId('');Alert.alert(tr('تم تسجيل أداء المورد'),`${item.amount.toFixed(2)} DH`);}catch(error){Alert.alert(tr('تعذر تسجيل الأداء'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}};
  const expenseCategories=[...new Set(expenses.map(item=>item.category).filter((value):value is string=>!!value))];
  const visibleExpenses=expenseCategoryFilter?expenses.filter(item=>item.category===expenseCategoryFilter):expenses;
  const todayForExpenses=localCalendarDate(new Date());
  const nextExpenseId=()=>expenses.reduce((next,item)=>Math.max(next,item.id+1),Date.now());
  const addExpense=()=>{
    const cents=Math.round(Number(expenseAmount.replace(',','.'))*100);
    const title=expenseTitle.trim();
    const category=expenseCategory.trim();
    if(!title||!Number.isSafeInteger(cents)||cents<=0){
      Alert.alert(tr('معلومات ناقصة'),tr('دخل وصف المصروف ومبلغ صحيح.'));
      return;
    }
    if(expenseFrequency){
      const startDate=expenseStart.trim()||todayForExpenses;
      if(!isValidIsoDate(startDate)){Alert.alert(tr('تاريخ غير صالح'),tr('دخل تاريخاً صحيحاً بصيغة YYYY-MM-DD.'));return;}
      const id=expenseSchedules.reduce((next,item)=>Math.max(next,item.id+1),Date.now());
      setExpenseSchedules(current=>[{id,title,category,amountCentimes:cents,
        frequency:expenseFrequency,startDate,nextDue:startDate},...current]);
      setExpenseFrequency(null);
      setExpenseStart('');
    }else{
      const usesBank=expensePaymentMethod==='بطاقة'||expensePaymentMethod==='تحويل';
      const bank=usesBank?bankAccounts.find(item=>item.id===expenseBankAccountId):undefined;
      if(usesBank&&!bank){Alert.alert(tr('معلومات ناقصة'),tr('اختار الحساب البنكي للتحويل.'));return;}
      if(bank&&cents>calculateBankBalance(bank,bankTransfers,payments,supplierPayments,bankOutflows)){
        Alert.alert(tr('تعذر تسجيل المصروف'),tr('المبلغ أكبر من رصيد الحساب البنكي المتوفر.'));return;
      }
      const id=nextExpenseId();
      setExpenses(current=>[{id,title,category,amount:cents/100,paymentMethod:expensePaymentMethod,
        date:new Date().toLocaleDateString('fr-MA'),bankAccountId:bank?.id},...current]);
      setExpenseCategoryFilter('');
    }
    setExpenseTitle('');
    setExpenseAmount('');
    setExpenseCategory('');
    setExpenseBankAccountId('');
  };
  const recordScheduledExpense=(scheduleId:number,dueDate:string)=>{
    const schedule=expenseSchedules.find(item=>item.id===scheduleId);
    if(!schedule||schedule.nextDue!==dueDate||
      expenses.some(item=>item.recurringExpenseId===scheduleId&&item.occurrenceDate===dueDate))return;
    const today=localCalendarDate(new Date());
    if(schedule.nextDue>today)return;
    const next=advanceRecurringExpense(schedule,today);
    const id=nextExpenseId();
    setExpenses(current=>[{id,title:schedule.title,amount:schedule.amountCentimes/100,category:schedule.category,
      date:today,paymentMethod:'نقداً',recurringExpenseId:schedule.id,occurrenceDate:dueDate},...current]);
    setExpenseSchedules(current=>current.map(item=>item.id===scheduleId?next:item));
    setExpenseCategoryFilter('');
  };
  const changeOpeningCash=()=>{const amount=Number(openingCashAmount.replace(',','.'));try{if(!openingCashAmount.trim())throw new Error('دخل رصيد افتتاحي صحيح.');const next=setCashOpeningBalance(cashAccount,amount,new Date().toLocaleDateString('fr-MA'));Alert.alert(tr('تأكيد الرصيد الافتتاحي'),`${amount.toFixed(2)} DH`,[{text:tr('إلغاء'),style:'cancel'},{text:tr('تأكيد'),onPress:()=>{setCashAccount(next);setOpeningCashAmount('');}}]);}catch(error){Alert.alert(tr('تعذر تحديث الصندوق'),error instanceof Error?tr(error.message):tr('دخل رصيد افتتاحي صحيح.'));}};
  const addManualCashMovement=()=>{const amount=Number(cashEntryAmount.replace(',','.'));try{const next=recordManualCashEntry(cashAccount,{id:Date.now(),date:new Date().toLocaleDateString('fr-MA'),direction:cashEntryDirection,amount,description:cashEntryDescription},cashBalanceCentimes);setCashAccount(next);setCashEntryAmount('');setCashEntryDescription('');Alert.alert(tr('تم تسجيل الحركة'),`${amount.toFixed(2)} DH`);}catch(error){Alert.alert(tr('تعذر تسجيل الحركة'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}};
  const addBankAccount=()=>{try{if(editingBankAccountId){const updated=renameBankAccount(bankAccounts,editingBankAccountId,bankName);setBankAccounts(updated);setEditingBankAccountId(null);setBankName('');Alert.alert(tr('تم تحديث الحساب البنكي'));return;}const opening=Number((bankOpeningAmount||'0').replace(',','.'));const account=createBankAccount({id:'bank-'+Date.now(),name:bankName,openingBalance:opening,openingDate:new Date().toLocaleDateString('fr-MA')},bankAccounts);setBankAccounts(current=>[account,...current]);setBankName('');setBankOpeningAmount('');if(!bankTransferAccountId)setBankTransferAccountId(account.id);Alert.alert(tr('تمت إضافة الحساب البنكي'),account.name);}catch(error){Alert.alert(tr(editingBankAccountId?'تعذر تحديث الحساب البنكي':'تعذر إضافة الحساب البنكي'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}};
  const removeBankAccount=(account:BankAccount)=>Alert.alert(tr('تأكيد حذف الحساب البنكي'),account.name,[{text:tr('إلغاء'),style:'cancel'},{text:tr('حذف الحساب'),style:'destructive',onPress:()=>{try{const updated=deleteBankAccount(bankAccounts,bankTransfers,account.id,[...payments,...supplierPayments,...bankOutflows]);setBankAccounts(updated);if(bankTransferAccountId===account.id)setBankTransferAccountId(updated[0]?.id||'');if(paymentBankAccountId===account.id)setPaymentBankAccountId('');if(supplierPaymentBankAccountId===account.id)setSupplierPaymentBankAccountId('');if(saleBankAccountId===account.id)setSaleBankAccountId('');if(purchaseBankAccountId===account.id)setPurchaseBankAccountId('');if(expenseBankAccountId===account.id)setExpenseBankAccountId('');if(editingBankAccountId===account.id){setEditingBankAccountId(null);setBankName('');}Alert.alert(tr('تم حذف الحساب البنكي'));}catch(error){Alert.alert(tr('تعذر حذف الحساب البنكي'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}}}]);
  const addBankTransfer=()=>{const amount=Number(bankTransferAmount.replace(',','.'));try{const account=bankAccounts.find(item=>item.id===bankTransferAccountId);const transfer=recordBankTransfer({id:'bank-transfer-'+Date.now(),bankAccountId:bankTransferAccountId,date:new Date().toLocaleDateString('fr-MA'),direction:bankTransferDirection,amount,description:bankTransferDescription},bankAccounts,bankTransfers,cashBalanceCentimes,payments,supplierPayments,bankOutflows);Alert.alert(tr('تأكيد التحويل بين الحسابات'),`${amount.toFixed(2)} DH • ${tr(bankTransferDirection==='cash_to_bank'?'من الصندوق إلى البنك':'من البنك إلى الصندوق')} • ${account?.name||''}`,[{text:tr('إلغاء'),style:'cancel'},{text:tr('تأكيد'),onPress:()=>{setBankTransfers(current=>[transfer,...current]);setBankTransferAmount('');setBankTransferDescription('');}}]);}catch(error){Alert.alert(tr('تعذر تسجيل التحويل'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}};
  const addQuote=()=>{const p=products.find(x=>String(x.id)===quoteProduct);const c=customers.find(x=>String(x.id)===quoteCustomer);const q=Number(quoteQty);if(!p||!c||!Number.isInteger(q)||q<1){Alert.alert(tr('معلومات ناقصة'),tr('اختار المنتج والزبون والكمية.'));return;}const x:Quote={id:Date.now(),productName:p.name,customerName:c.name,qty:q,unitPrice:p.price,total:q*p.price,date:new Date().toLocaleDateString('fr-MA'),status:'معلق'};setQuotes(v=>[x,...v]);setQuoteQty('1');Alert.alert(tr('تم حفظ عرض السعر'),`${x.total.toFixed(2)} DH`);};
  const convertQuote=(quote:QuoteForConversion,type:QuoteConversionType,direct=false,applyCredit=true):boolean=>{
    try{
      if(type==='delivery'&&quote.lines?.length){
        const stockError=validateStockDemand(stockMovements,activeWarehouseId,quote.lines.map(line=>({productId:String(line.productId),quantity:line.qty})));
        if(stockError)throw new Error(stockError);
      }
      const directInvoiceQuantities=new Map<number,number>();
      if(type==='invoice'&&direct){
        for(const line of quote.lines||[])directInvoiceQuantities.set(line.productId,(directInvoiceQuantities.get(line.productId)||0)+line.qty);
        const stockError=validateStockDemand(stockMovements,activeWarehouseId,(quote.lines||[]).map(line=>({productId:String(line.productId),quantity:line.qty})));
        if(stockError)throw new Error(stockError);
      }
      const result=createConvertedDocument(
        quote,type,documents,products,Date.now(),new Date().toLocaleDateString('fr-MA'),
      );
      let convertedDocument:CommercialDocument=result.document;if(type==='invoice'){const customer=customers.find(item=>item.name===quote.customerName);if(customer?.paymentDelayDays!==undefined)convertedDocument={...result.document,paymentDelayDays:customer.paymentDelayDays};}
      let appliedCreditCentimes=0;
      if(type==='invoice'){const contact=customers.find(item=>item.name===quote.customerName);const creditPool=salesReturns.filter(item=>item.customerName===quote.customerName).reduce((sum,item)=>sum+(item.unappliedCentimes||0),0);const canUseCredits=!direct||applyCredit;const plannedCredit=canUseCredits?Math.min(creditPool,Math.round(result.document.total*100)):0;const currentDue=balanceFor(quote.customerName)?.outstandingCentimes||0;if(!canExtendCredit({creditLimitCentimes:contact?.creditLimitCentimes},currentDue,Math.round(result.document.total*100)-plannedCredit))throw new Error('هاد الفاتورة غادي تفوت سقف الدين المحدد للزبون.');}
      if(type==='invoice'){
        const availableCredits=salesReturns.filter(item=>item.customerName===quote.customerName&&(item.unappliedCentimes||0)>0);
        const credit=applyExistingCustomerCreditsWhenSelected(availableCredits.map(item=>({id:item.id,unappliedCentimes:item.unappliedCentimes||0})),result.document.id,Math.round(result.document.total*100),!direct||applyCredit);
        appliedCreditCentimes=credit.creditedCentimes;
        const status=appliedCreditCentimes>=Math.round(result.document.total*100)?'paid':appliedCreditCentimes>0?'partially_paid':result.document.status;
        convertedDocument={...result.document,paidCentimes:0,creditedCentimes:appliedCreditCentimes,status};
        if(credit.allocations.length)setSalesReturns(current=>applyCustomerCreditsToSalesReturns(current,credit.allocations,result.document.id,status==='paid'?'paid':'partially_paid'));
      }
      setDocuments(current=>[convertedDocument,...current]);
      if(type==='delivery'){setProducts(result.updatedProducts as Product[]);const delivery=result.document;setStockMovements(v=>[...v,...delivery.lines.map((line,index)=>({id:'delivery-'+delivery.id+'-'+index,productId:String(line.productId),warehouseId:activeWarehouseId,kind:'sale' as const,quantity:line.qty,createdAt:new Date().toISOString(),reference:delivery.number,note:'سند خروج'}))]);}
      else if(type==='invoice'&&direct){const invoice=result.document;setProducts(current=>current.map(product=>{const quantity=directInvoiceQuantities.get(product.id)||0;return quantity?{...product,qty:product.qty-quantity}:product;}));setStockMovements(current=>[...current,...Array.from(directInvoiceQuantities.entries()).map(([productId,quantity])=>({id:'invoice-'+invoice.id+'-'+productId,productId:String(productId),warehouseId:activeWarehouseId,kind:'sale' as const,quantity,createdAt:new Date().toISOString(),reference:invoice.number,note:'فاتورة مباشرة'}))]);}
      Alert.alert(tr('تم التحويل'),type==='invoice'?`${tr('تسجلات الفاتورة.')}${appliedCreditCentimes?` ${tr('رصيد سابق مستعمل:')} ${(appliedCreditCentimes/100).toFixed(2)} DH`:''}`:tr(type==='delivery'?'تسجل سند الخروج وتحدّث المخزون.':type==='order'?'تسجل طلب الزبون.':'تسجلات الفاتورة الأولية.'));
      return true;
    }catch(error){
      Alert.alert(tr('تعذر التحويل'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));
      return false;
    }
  };
  const addPayment=()=>{
    const c=customers.find(x=>String(x.id)===paymentCustomer);
    const a=Number(paymentAmount.replace(',','.'));
    if(!c||!Number.isFinite(a)||a<=0){Alert.alert(tr('معلومات ناقصة'),tr('اختار الزبون ودخل مبلغ صحيح.'));return;}if(paymentMethod==='شيك'&&!paymentChequeReference.trim()){Alert.alert(tr('معلومات ناقصة'),tr('مرجع الشيك إجباري.'));return;}
    const paymentBank=paymentMethod==='تحويل'?bankAccounts.find(item=>item.id===paymentBankAccountId):undefined;
    if(paymentMethod==='تحويل'&&!paymentBank){Alert.alert(tr('معلومات ناقصة'),tr('اختار الحساب البنكي للتحويل.'));return;}
    const invoice=documents.find(d=>d.id===Number(paymentDocument)&&d.type==='invoice'&&d.customerName===c.name);
    if(paymentDocument&&!invoice){Alert.alert(tr('الفاتورة غير موجودة'),tr('عاود اختار فاتورة صالحة لهذا الزبون.'));return;}
    let paymentAllocations:{documentId:number;amountCentimes:number}[]=[];
    let openingBalanceAppliedCentimes=0;
    if(invoice){
      try{
        const result=applyPaymentToInvoice({type:'invoice',total:invoice.total,paidCentimes:invoice.paidCentimes,creditedCentimes:invoice.creditedCentimes,status:invoice.status},Math.round(a*100));
        paymentAllocations=[{documentId:invoice.id,amountCentimes:Math.round(a*100)}];
        setDocuments(current=>current.map(d=>d.id===invoice.id?{...d,paidCentimes:result.invoice.paidCentimes,creditedCentimes:result.invoice.creditedCentimes,status:result.invoice.status}:d));
      }catch(error){Alert.alert(tr('تعذر تسجيل الأداء'),error instanceof Error?tr(error.message):tr('راجع مبلغ الأداء.'));return;}
    }else{
      const openInvoices=documents.filter(d=>d.type==='invoice'&&d.customerName===c.name&&Math.round(d.total*100)>(d.paidCentimes||0)+(d.creditedCentimes||0));
      const invoiceDueCentimes=openInvoices.reduce((sum,d)=>sum+Math.max(0,Math.round(d.total*100)-(d.paidCentimes||0)-(d.creditedCentimes||0)),0);
      const openingDueCentimes=Math.max(0,(c.openingBalanceCentimes||0)-(balanceFor(c.name)?.openingBalancePaidCentimes||0));
      const requestedCentimes=Math.round(a*100);
      let allocation:{invoicePaymentCentimes:number;openingBalanceAppliedCentimes:number;unappliedCentimes:number};
      try{allocation=allocatePaymentAcrossCustomerDebt(requestedCentimes,invoiceDueCentimes,openingDueCentimes);}catch(error){Alert.alert(tr('تعذر تسجيل الأداء'),error instanceof Error?tr(error.message):tr('راجع مبلغ الأداء.'));return;}
      const invoicePaymentCentimes=allocation.invoicePaymentCentimes;
      if(invoicePaymentCentimes>0){
        try{
          const allocations=allocatePaymentAcrossInvoices(openInvoices.map(d=>({id:d.id,total:d.total,paidCentimes:d.paidCentimes,creditedCentimes:d.creditedCentimes,status:d.status})),invoicePaymentCentimes);
          paymentAllocations=allocations.map(item=>({documentId:item.invoiceId,amountCentimes:item.allocatedCentimes}));
          setDocuments(current=>current.map(d=>{const allocation=allocations.find(item=>item.invoiceId===d.id);return allocation?{...d,paidCentimes:allocation.paidCentimes,creditedCentimes:allocation.creditedCentimes??d.creditedCentimes,status:allocation.status}:d;}));
        }catch(error){Alert.alert(tr('تعذر تسجيل الأداء'),error instanceof Error?tr(error.message):tr('راجع مبلغ الأداء.'));return;}
      }
      openingBalanceAppliedCentimes=allocation.openingBalanceAppliedCentimes;
    }
    setPayments(v=>[{id:Date.now(),customerName:c.name,amount:a,method:paymentMethod,date:new Date().toLocaleDateString('fr-MA'),note:paymentNote.trim(),...(paymentMethod==='شيك'?{reference:paymentChequeReference.trim()}:{}),...(openingBalanceAppliedCentimes>0?{openingBalanceAppliedCentimes}:{}),...(paymentBank?{bankAccountId:paymentBank.id}:{}),...(invoice?{documentId:invoice.id}:{}),...(paymentAllocations.length?{allocations:paymentAllocations}:{})},...v]);
    setPaymentAmount('');setPaymentNote('');setPaymentDocument('');setPaymentBankAccountId('');setPaymentChequeReference('');
    Alert.alert(tr('تم تسجيل الأداء'),invoice?tr('تحدّث الرصيد المتبقي ديال الفاتورة.'):openingBalanceAppliedCentimes>0?tr('تسجل الأداء على الرصيد الافتتاحي.'):paymentAllocations.length?tr('توزع الأداء تلقائياً على أقدم الفواتير المفتوحة.'):tr('ما كايناش فاتورة مفتوحة؛ تسجل الأداء كدفعة غير مخصصة.'));
  };
  const applyCustomerCreditToSelectedInvoice=()=>{
    const invoice=selectedPaymentInvoice;
    const customerName=customers.find(item=>String(item.id)===paymentCustomer)?.name;
    if(!invoice||!customerName||invoice.customerName!==customerName){Alert.alert(tr('تعذر تطبيق الرصيد'),tr('اختار زبوناً وفاتورة مفتوحة صالحة.'));return;}
    const due=Math.max(0,Math.round(invoice.total*100)-(invoice.paidCentimes||0)-(invoice.creditedCentimes||0));
    if(!due||!selectedCustomerCreditCentimes){Alert.alert(tr('تعذر تطبيق الرصيد'),tr('ما كاين لا دين مفتوح لا رصيد متاح.'));return;}
    try{
      const eligible=salesReturns.filter(item=>item.customerName===customerName&&(item.unappliedCentimes||0)>0);
      const credit=applyExistingCustomerCredits(eligible.map(item=>({id:item.id,unappliedCentimes:item.unappliedCentimes||0})),invoice.id,due);
      if(!credit.allocations.length){Alert.alert(tr('تعذر تطبيق الرصيد'),tr('ما كاين لا دين مفتوح لا رصيد متاح.'));return;}
      Alert.alert(tr('تأكيد تطبيق الرصيد'),`${(credit.creditedCentimes/100).toFixed(2)} DH • ${invoice.number}`,[{text:tr('إلغاء'),style:'cancel'},{text:tr('تأكيد'),onPress:()=>{try{const nextCredited=(invoice.creditedCentimes||0)+credit.creditedCentimes;const status=(invoice.paidCentimes||0)+nextCredited>=Math.round(invoice.total*100)?'paid':'partially_paid';setSalesReturns(current=>applyCustomerCreditsToSalesReturns(current,credit.allocations,invoice.id,status));setDocuments(current=>current.map(item=>item.id===invoice.id?{...item,creditedCentimes:nextCredited,status}:item));Alert.alert(tr('تم تطبيق الرصيد'),`${(credit.creditedCentimes/100).toFixed(2)} DH • ${invoice.number}`);}catch(error){Alert.alert(tr('تعذر تطبيق الرصيد'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}}}]);
    }catch(error){Alert.alert(tr('تعذر تطبيق الرصيد'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}
  };
  const importBankStatement=async()=>{
    if(!bankTransferAccountId){Alert.alert(tr('معلومات ناقصة'),tr('اختار الحساب البنكي'));return;}
    try{
      setBankStatementBusy(true);
      const picked=await DocumentPicker.getDocumentAsync({type:['text/csv','text/plain','application/vnd.ms-excel'],copyToCacheDirectory:true,multiple:false});
      if(picked.canceled||!picked.assets.length)return;
      const csv=await FileSystem.readAsStringAsync(picked.assets[0].uri,{encoding:FileSystem.EncodingType.UTF8});
      const parsed=parseBankStatementCsv(csv,bankTransferAccountId,bankStatementLines);
      if(!parsed.lines.length){Alert.alert(tr('تعذر استيراد كشف البنك'),tr(parsed.errors[0]||'ما لقيناش حركات صالحة في الملف.'));return;}
      setBankStatementLines(current=>[...current,...parsed.lines]);
      const closing=[...parsed.lines].reverse().find(line=>line.reportedBalanceCentimes!==undefined)?.reportedBalanceCentimes;
      if(closing!==undefined)setBankStatementClosingBalance((closing/100).toFixed(2));
      Alert.alert(tr('تم تحميل كشف البنك'),`${parsed.lines.length} • ${tr('حركة مستوردة')}${parsed.rejected?` • ${parsed.rejected} ${tr('سطور مرفوضة أو مكررة')}`:''}`);
    }catch(error){Alert.alert(tr('تعذر استيراد كشف البنك'),error instanceof Error?tr(error.message):tr('راجع البيانات وحاول من جديد.'));}
    finally{setBankStatementBusy(false);}
  };
  const toggleBankStatementConfirmation=(lineId:string)=>{
    const match=selectedStatementMatches.find(item=>item.lineId===lineId);
    if(!match||match.status!=='matched'||!match.ledgerEntryId)return;
    setConfirmedBankStatementLineIds(current=>current.includes(lineId)?current.filter(id=>id!==lineId):[...current,lineId]);
  };
  const saveBankReconciliation=()=>{
    if(!selectedBankAccount||!selectedReconciliation||!selectedStatementLines.length){Alert.alert(tr('تعذر حفظ التسوية'),tr('استورد كشفاً بنكياً صالحاً أولاً.'));return;}
    const parsedClosing=Number(bankStatementClosingBalance.replace(',','.'));
    const reported=selectedReconciliation.reportedBalanceCentimes??(bankStatementClosingBalance.trim()&&Number.isFinite(parsedClosing)?Math.round(parsedClosing*100):undefined);
    if(reported===undefined){Alert.alert(tr('تعذر حفظ التسوية'),tr('كشف البنك خاصو يتضمن رصيداً ختامياً قبل حفظ التسوية.'));return;}
    const ordered=[...selectedStatementLines].sort((a,b)=>a.date.localeCompare(b.date));
    const confirmed=selectedStatementLines.filter(line=>confirmedBankStatementLineIds.includes(line.id)&&selectedStatementMatches.some(match=>match.lineId===line.id&&match.status==='matched')).length;
    const record:BankReconciliationRecord={id:`reconciliation-${Date.now()}`,bankAccountId:selectedBankAccount.id,createdAt:new Date().toISOString(),fromDate:ordered[0].date,toDate:ordered[ordered.length-1].date,reportedBalanceCentimes:reported,expectedBalanceCentimes:selectedReconciliation.expectedBalanceCentimes,differenceCentimes:reported-selectedReconciliation.expectedBalanceCentimes,matched:selectedReconciliation.matched,confirmed,unmatched:selectedReconciliation.unmatched,ambiguous:selectedReconciliation.ambiguous};
    setBankReconciliationHistory(current=>[record,...current]);
    Alert.alert(tr('تم حفظ التسوية'),`${tr('فرق الرصيد:')} ${(record.differenceCentimes/100).toFixed(2)} DH`);
  };
  const exportBackup=async()=>{try{setBackupBusy(true);const json=await createBackup({language,companyProfile,products,stockMovements,warehouses,activeWarehouseId,customers,sales,purchases,supplierOrders,supplierRfqs,parkedSales,contactInteractions,expenseSchedules,expenses,suppliers,quotes,payments,documents,projects,salesReturns,supplierPayments,cashAccount,bankAccounts,bankTransfers,bankStatementLines,confirmedBankStatementLineIds,bankReconciliationHistory});const directory=FileSystem.cacheDirectory;if(!directory)throw new Error('cache unavailable');const uri=`${directory}HamZa-backup-${Date.now()}.json`;await FileSystem.writeAsStringAsync(uri,json,{encoding:FileSystem.EncodingType.UTF8});if(!await Sharing.isAvailableAsync())throw new Error('sharing unavailable');await Sharing.shareAsync(uri,{mimeType:'application/json',dialogTitle:tr('مشاركة نسخة JSON')});}catch(e){Alert.alert(tr('خطأ'),tr('ما قدرناش نوجدوا النسخة الاحتياطية.'));}finally{setBackupBusy(false);}};
  const chooseBackupFile=async()=>{try{const result=await DocumentPicker.getDocumentAsync({type:['application/json','text/json'],copyToCacheDirectory:true,multiple:false});if(result.canceled||!result.assets.length)return;const json=await FileSystem.readAsStringAsync(result.assets[0].uri,{encoding:FileSystem.EncodingType.UTF8});JSON.parse(json);setBackupText(json);Alert.alert(tr('تم تحميل ملف النسخة'),result.assets[0].name);}catch{Alert.alert(tr('تعذر قراءة ملف النسخة'),tr('اختار ملف JSON صالح صادر من HamZa.'));}};
  const importBackup=()=>{Alert.alert(tr('استرجاع البيانات'),tr('هاد العملية غادي تعوض البيانات الحالية بالنسخة اللي لصقتي. واش متأكد؟'),[{text:tr('إلغاء'),style:'cancel'},{text:tr('استرجاع البيانات'),style:'destructive',onPress:async()=>{try{setBackupBusy(true);const d=await restoreBackup(backupText);setLanguage(d.language==='FR'?'FR':'AR');setCompanyProfile(normalizeCompanyProfile(d.companyProfile));const restoredWarehouses=normalizeWarehouses(d.warehouses);const restoredActiveWarehouse=selectActiveWarehouse(restoredWarehouses,d.activeWarehouseId);setWarehouses(restoredWarehouses);setActiveWarehouseId(restoredActiveWarehouse);setProducts(Array.isArray(d.products)?d.products as Product[]:[]);setStockMovements(Array.isArray(d.stockMovements)?d.stockMovements as StockMovement[]:(Array.isArray(d.products)?(d.products as Product[]).filter(p=>p.qty>0).map(p=>({id:'opening-backup-'+p.id,productId:String(p.id),warehouseId:restoredActiveWarehouse,kind:'opening' as const,quantity:p.qty,unitCost:p.costPrice||0,createdAt:new Date().toISOString(),note:'رصيد افتتاحي مرحّل من النسخة الاحتياطية'})):[]));setCustomers(Array.isArray(d.customers)?d.customers as Customer[]:[]);setSales(Array.isArray(d.sales)?d.sales as Sale[]:[]);setPurchases(Array.isArray(d.purchases)?(d.purchases as Purchase[]).map(p=>({...p,paidAmount:normalizePurchasePaidAmount(p.total,p.paidAmount)})):[]);setSupplierOrders(Array.isArray(d.supplierOrders)?d.supplierOrders as SupplierOrder[]:[]);setSupplierRfqs(normalizeSupplierRfqs(d.supplierRfqs));setParkedSales(normalizeParkedSales(d.parkedSales));setContactInteractions(normalizeContactInteractions(d.contactInteractions));setExpenseSchedules(normalizeRecurringExpenses(d.expenseSchedules));setExpenses(Array.isArray(d.expenses)?d.expenses as Expense[]:[]);setSuppliers(Array.isArray(d.suppliers)?d.suppliers as Supplier[]:[]);setQuotes(Array.isArray(d.quotes)?d.quotes as Quote[]:[]);setPayments(Array.isArray(d.payments)?d.payments as Payment[]:[]);setDocuments(Array.isArray(d.documents)?d.documents as CommercialDocument[]:[]);setProjects(normalizeProjects(d.projects));setSalesReturns(normalizeSalesReturns(d.salesReturns));setSupplierPayments(normalizeSupplierPayments(d.supplierPayments));setCashAccount(normalizeCashAccount(d.cashAccount));const normalizedBanks=normalizeBankAccounts(d.bankAccounts);setBankAccounts(normalizedBanks);setBankTransfers(normalizeBankTransfers(d.bankTransfers,normalizedBanks));setBankStatementLines(normalizeBankStatementLines(d.bankStatementLines,normalizedBanks));setConfirmedBankStatementLineIds(Array.isArray(d.confirmedBankStatementLineIds)?(d.confirmedBankStatementLineIds as unknown[]).filter((id):id is string=>typeof id==='string'):[]);setBankReconciliationHistory(normalizeBankReconciliationHistory(d.bankReconciliationHistory,normalizedBanks));setStorageReady(true);setBackupText('');Alert.alert(tr('تم الاسترجاع'),tr('ترجعات البيانات بنجاح.'));}catch(e){Alert.alert(tr('تعذر الاسترجاع'),e instanceof Error?tr(e.message):tr('النسخة غير صالحة.'));}finally{setBackupBusy(false);}}}]);};
  const exportPdf=async(title:string,customerName:string,lines:string[],total?:number)=>{
    try{
      const rtl=language==='AR';
      const labels=rtl
        ? {client:'الزبون',date:'التاريخ',total:'المجموع',thanks:'شكراً على ثقتكم'}
        : {client:'Client',date:'Date',total:'Total',thanks:'Merci pour votre confiance'};
      const direction=rtl?'rtl':'ltr';
      const companyLogoHtml=companyProfile.logoData?'<img src="'+htmlSafe(companyProfile.logoData)+'" style="max-width:110px;max-height:80px;object-fit:contain"/>':'';
      const html=`<html lang="${rtl?'ar':'fr'}" dir="${direction}"><meta charset="utf-8"><body style="font-family:Arial,sans-serif;padding:28px;color:#222;direction:${direction};text-align:${rtl?'right':'left'}">${companyLogoHtml}<h1 style="color:#9A762D">${htmlSafe(companyProfile.name.trim()||'HamZa')}</h1><p>${htmlSafe(companyProfile.address)} ${htmlSafe(companyProfile.phone)} ${htmlSafe(companyProfile.email)}</p><p>${htmlSafe(companyProfile.ice?`ICE: ${companyProfile.ice}`:'')} ${htmlSafe(companyProfile.rc?`RC: ${companyProfile.rc}`:'')} ${htmlSafe(companyProfile.taxId?`IF: ${companyProfile.taxId}`:'')}</p><h2>${htmlSafe(title)}</h2>${customerName?`<p>${labels.client}: ${htmlSafe(customerName)}</p>`:''}<p>${labels.date}: ${new Date().toLocaleDateString(rtl?'ar-MA':'fr-MA')}</p><hr/>${lines.map(x=>`<p>${htmlSafe(x)}</p>`).join('')}<hr/>${total===undefined?'':`<h2>${labels.total}: ${total.toFixed(2)} DH</h2>`}<p>${labels.thanks}</p></body></html>`;
      const file=await Print.printToFileAsync({html});
      if(await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri,{mimeType:'application/pdf',dialogTitle:title});
      else Alert.alert(tr('PDF جاهز'),file.uri);
    }catch(e){Alert.alert(tr('خطأ'),tr('تعذر إنشاء PDF. تأكد من تثبيت مكتبات expo-print و expo-sharing.'));}
  };
  const checkoutPos=(data:{customerId?:number;customerName:string;lines:{productId:number;name:string;quantity:number;unitPrice:number;discount:number}[];paymentMethod:'cash'|'card'|'transfer'|'credit';total:number;paidAmount:number;bankAccountId?:string;creditPaymentMethod?:'cash'|'card'|'transfer'})=>{
    const receivedBankMethod=data.paymentMethod==='credit'?data.creditPaymentMethod||'cash':data.paymentMethod;
    const bankAccount=(receivedBankMethod==='card'||receivedBankMethod==='transfer')?bankAccounts.find(item=>item.id===data.bankAccountId):undefined;
    if((receivedBankMethod==='card'||receivedBankMethod==='transfer')&&!bankAccount){Alert.alert(tr('معلومات ناقصة'),tr('اختار الحساب البنكي للتحويل.'));return false;}
    if(data.paymentMethod==='credit'){const contact=customers.find(item=>item.id===data.customerId);const availableCredit=salesReturns.filter(item=>item.customerName===data.customerName).reduce((sum,item)=>sum+(item.unappliedCentimes||0),0);const dueCentimes=Math.max(0,Math.round(data.total*100)-Math.round(data.paidAmount*100)-Math.min(availableCredit,Math.max(0,Math.round(data.total*100)-Math.round(data.paidAmount*100))));if(!canExtendCredit({creditLimitCentimes:contact?.creditLimitCentimes},balanceFor(data.customerName)?.outstandingCentimes||0,dueCentimes)){Alert.alert(tr('تجاوز سقف الدين'),tr('هاد البيع غادي يفوت سقف الدين المحدد للزبون.'));return false;}}
    const invalid=data.lines.find(line=>{const product=products.find(p=>p.id===line.productId);return !product||warehouseStock(stockMovements,String(line.productId),activeWarehouseId)<line.quantity;});
    if(invalid){Alert.alert(tr('المخزون تبدل'),tr('الكمية المتوفرة ما بقاتش كافية. راجع السلة.'));return false;}
    const subtotal=data.lines.reduce((sum,line)=>sum+line.quantity*line.unitPrice-line.discount,0);
    const globalDiscount=Math.max(0,subtotal-data.total);
    const today=new Date().toLocaleDateString('fr-MA');
    const transactionId=Date.now();
    const invoiceId=transactionId+data.lines.length+1;
    const paidCentimes=Math.round(data.paidAmount*100);
    const customerCredits=data.paymentMethod==='credit'&&data.customerId? salesReturns.filter(item=>item.customerName===data.customerName&&(item.unappliedCentimes||0)>0):[];
    const carriedCredit=applyExistingCustomerCredits(customerCredits.map(item=>({id:item.id,unappliedCentimes:item.unappliedCentimes||0})),invoiceId,Math.max(0,Math.round(data.total*100)-paidCentimes));
    const creditedCentimes=carriedCredit.creditedCentimes;
    const invoiceStatus=paidCentimes+creditedCentimes>=Math.round(data.total*100)?'paid':paidCentimes+creditedCentimes>0?'partially_paid':'صادرة';
    if(carriedCredit.allocations.length)setSalesReturns(current=>applyCustomerCreditsToSalesReturns(current,carriedCredit.allocations,invoiceId,invoiceStatus==='paid'?'paid':'partially_paid'));
    const records=data.lines.map((line,index)=>{const raw=line.quantity*line.unitPrice-line.discount;const share=subtotal>0?globalDiscount*(raw/subtotal):0;return {id:transactionId+index,productId:line.productId,warehouseId:activeWarehouseId,documentId:invoiceId,productName:line.name,customerName:data.customerName,qty:line.quantity,unitPrice:line.unitPrice,unitCost:products.find(product=>product.id===line.productId)?.costPrice,total:Math.max(0,raw-share),discount:line.discount+share,date:today,paymentMethod:data.paymentMethod};});
    setSales(current=>[...records,...current]);
    setProducts(current=>current.map(product=>{const sold=data.lines.filter(line=>line.productId===product.id).reduce((sum,line)=>sum+line.quantity,0);return sold?{...product,qty:product.qty-sold}:product;}));
    setStockMovements(current=>[...current,...data.lines.map((line,index)=>({id:'pos-'+Date.now()+'-'+index,productId:String(line.productId),warehouseId:activeWarehouseId,kind:'sale' as const,quantity:line.quantity,createdAt:new Date().toISOString(),note:'بيع نقطة البيع'}))]);
    const invoice:CommercialDocument={id:invoiceId,number:'FV-'+invoiceId,type:'invoice',customerName:data.customerName,total:data.total,paidCentimes,creditedCentimes,status:invoiceStatus,date:today,sourceQuoteId:-invoiceId,...(customers.find(item=>item.name===data.customerName)?.paymentDelayDays!==undefined?{paymentDelayDays:customers.find(item=>item.name===data.customerName)?.paymentDelayDays}:{}),lines:records.map(record=>({productId:record.productId,productName:record.productName,qty:record.qty,unitPrice:record.unitPrice,total:record.total}))};
    setDocuments(current=>[invoice,...current]);
    const methodLabel=data.paymentMethod==='cash'?'نقداً':data.paymentMethod==='card'?'بطاقة':data.paymentMethod==='credit'?'دين':'تحويل';
    const receivedMethodLabel=receivedBankMethod==='cash'?'نقداً':receivedBankMethod==='card'?'بطاقة':'تحويل';
    if(paidCentimes>0)setPayments(current=>[{id:invoiceId+1,customerName:data.customerName,amount:paidCentimes/100,method:receivedMethodLabel,date:today,note:'أداء نقطة البيع',documentId:invoiceId,allocations:[{documentId:invoiceId,amountCentimes:paidCentimes}],...(bankAccount?{bankAccountId:bankAccount.id}:{})},...current]);
    const due=Math.max(0,data.total-(paidCentimes+creditedCentimes)/100);
    exportPdf('Reçu de vente',data.customerName,[...records.map(record=>record.productName+' × '+record.qty+' — '+record.total.toFixed(2)+' DH'),tr('طريقة الأداء:')+' '+tr(methodLabel),...(data.paymentMethod==='credit'&&paidCentimes>0?[tr('طريقة أداء التسبيق')+': '+tr(receivedMethodLabel)]:[]),tr('المؤدى الآن:')+' '+(paidCentimes/100).toFixed(2)+' DH',...(creditedCentimes>0?[tr('رصيد سابق مستعمل:')+' '+(creditedCentimes/100).toFixed(2)+' DH']:[]),...(due>0?[tr('الباقي:')+' '+due.toFixed(2)+' DH']:[])],data.total);
    return true;
  };
  const [creatingOrder,setCreatingOrder]=useState(false);
  const screenScrollRef=useRef<ScrollView>(null);
  const go=(s:string)=>{
    setScreen(s);
    setSearch('');
    setCreatingOrder(false);
    setReceivingLine(null);
    setReceiptQuantity('');
    setBatchReceipt(null);
    setSupplierInvoiceDraft(null);
    setHistoryContact(null);
    screenScrollRef.current?.scrollTo({y:0,animated:false});
  };
  const productImageDistance=new Map(imageSearchMatches.map(match=>[match.id,match.distance]));
  const visibleProducts=products.filter(product=>imageSearchActive?productImageDistance.has(product.id):[product.name,product.reference||'',product.barcode||'',product.category||'',product.brand||'',product.unit||'',product.variant||''].some(value=>value.toLowerCase().includes(productSearch.trim().toLowerCase()))).sort((left,right)=>imageSearchActive?(productImageDistance.get(left.id)??65)-(productImageDistance.get(right.id)??65):0);
  const documentType=screen==='الفواتير'?'invoice':screen==='فاتورة أولية'?'proforma':screen==='طلبات الزبناء'?'order':'delivery';
  const documentTitle=screen==='Bon de sortie'?'سندات الخروج':screen;
  const screenDocuments=documents.filter(document=>document.type===documentType);
  const isDashboard=screen==='الرئيسية';
  const dueFollowUps=isDashboard?dueContactInteractions(contactInteractions,localCalendarDate(new Date())):[];
  if(!loaded)return <SafeAreaView style={s.safe}><StatusBar style="light"/><ActivityIndicator color={GOLD} style={{flex:1}}/></SafeAreaView>;
  return <SafeAreaView style={[s.safe,isDashboard&&dashboard.background,{direction:getLayoutDirection(language)}]}><StatusBar style={isDashboard?'dark':'light'}/><View style={[s.header,isDashboard&&dashboard.header]}><View><Text style={[s.brand,isDashboard&&dashboard.brand]}>HamZa</Text><Text style={[s.sub,isDashboard&&dashboard.caption]}>{language==='FR'?'Gestion commerciale':'تسيير تجاري'}</Text></View>{screen==='المشتريات'&&<Pressable testID="dashboard-back" style={s.lang} onPress={()=>go('الرئيسية')}>
      <Text style={s.gold}>{tr('⌂ الرئيسية')}</Text>
    </Pressable>}<Pressable testID="language-toggle" onPress={()=>setLanguage(language==='AR'?'FR':'AR')} style={[s.lang,isDashboard&&dashboard.language]}><Text style={[s.gold,isDashboard&&dashboard.accent]}>{language}</Text></Pressable></View>
    <ScrollView ref={screenScrollRef} contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      {!storageReady&&<View style={s.note}><Text style={s.panelText}>{tr('الحفظ متوقف لحماية بياناتك. استرجع نسخة احتياطية صالحة قبل المتابعة.')}</Text><Pressable onPress={()=>go('النسخ الاحتياطي')}><Text style={s.gold}>{tr('فتح النسخ الاحتياطي')}</Text></Pressable></View>}<View style={s.topline}><Pressable testID={screen==='المشتريات'?undefined:'dashboard-back'} onPress={()=>go('الرئيسية')}><Text style={[s.back,isDashboard&&dashboard.accent]}>{tr('⌂ الرئيسية')}</Text></Pressable><Text testID="screen-heading" style={[s.heading,isDashboard&&dashboard.heading]}>{tr(isDashboard?'لوحة القيادة':screen)}</Text></View>
      {screen==='الرئيسية'?<>
        <View style={dashboard.toolbar}>
          <Pressable style={dashboard.control} onPress={()=>go('المخزون')}>
            <Text style={dashboard.caption}>{tr('المخزون')}</Text>
            <Text style={dashboard.heading}>{warehouses.find(item=>item.id===activeWarehouseId)?.name||activeWarehouseId} ›</Text>
          </Pressable>
          <Pressable style={dashboard.control} onPress={()=>go('فاتورة مباشرة')}>
            <Text style={dashboard.accent}>＋ {tr('إنشاء الفاتورة')}</Text>
          </Pressable>
        </View>
        <Text style={dashboard.section}>{tr('الأداء التجاري')}</Text>
        <View style={dashboard.cards}>
          {[
            {label:'المبيعات', amount:salesTotal, target:'المبيعات'},
            {label:'هامش الربح الإجمالي', amount:profitLoss.grossProfitOnCostedSales, target:'التقارير'},
            {label:'المشتريات والمصاريف', amount:purchaseTotal+expenseTotal, target:'التقارير'},
          ].map(metric=><Pressable key={metric.label} style={dashboard.card} onPress={()=>go(metric.target)}>
            <Text style={dashboard.caption}>{tr(metric.label)}</Text>
            <Text style={dashboard.amount}>{metric.amount.toFixed(2)} DH</Text>
          </Pressable>)}
        </View>
        {profitLoss.uncostedRevenue>0&&<Text style={dashboard.caption}>{tr('قيمة المبيعات بلا تكلفة محفوظة:')} {profitLoss.uncostedRevenue.toFixed(2)} DH</Text>}
        {(overdueInvoices.length>0||overduePurchases.length>0)&&<View style={[dashboard.card,dashboard.fullCard]}><Text style={dashboard.section}>{tr('مستحقات متأخرة')}</Text>{overdueInvoices.slice(0,4).map(item=><View key={'overdue-invoice-'+item.id} style={[s.row,{alignItems:'center',marginTop:6}]}><Text style={[dashboard.caption,{flex:1}]}>{item.name} • {item.number} • {item.amountCentimes/100} DH • {tr('تاريخ الاستحقاق')}: {item.dueDate}</Text><Pressable onPress={()=>{const customer=customers.find(contact=>contact.name===item.name);setPaymentCustomer(customer?String(customer.id):'');setPaymentDocument(String(item.id));setPaymentAmount((item.amountCentimes/100).toFixed(2));setScreen('الأداءات');}}><Text style={dashboard.accent}>{tr('تسديد')}</Text></Pressable></View>)}{overduePurchases.slice(0,4).map(item=><View key={'overdue-purchase-'+item.id} style={[s.row,{alignItems:'center',marginTop:6}]}><Text style={[dashboard.caption,{flex:1}]}>{item.name} • {item.amount.toFixed(2)} DH • {tr('تاريخ الاستحقاق')}: {item.dueDate}</Text><Pressable onPress={()=>{setSupplierPaymentPurchaseId(item.id);setSupplierPaymentOpeningSupplierId(null);setSupplierPaymentAmount(item.amount.toFixed(2));setScreen('المشتريات');}}><Text style={dashboard.accent}>{tr('تسديد')}</Text></Pressable></View>)}</View>}
        {dueFollowUps.length>0&&<View style={[dashboard.card,dashboard.fullCard]}>
          <Text style={dashboard.section}>{tr('متابعات مستحقة')}</Text>
          {dueFollowUps.slice(0,6).map(item=>{
            const type=item.contactType;
            const contact=(type==='customer'?customers:suppliers).find(row=>row.id===item.contactId);
            return contact&&<Pressable key={item.id} onPress={()=>setHistoryContact({id:contact.id,name:contact.name,type})}>
              <Text style={dashboard.accent}>{contact.name} · {item.followUpDate}</Text>
              <Text style={dashboard.caption}>{item.summary}</Text>
            </Pressable>;
          })}
        </View>}
        <Text style={dashboard.section}>{tr('المخزون والديون والصندوق')}</Text>
        <View style={dashboard.cards}>
          {[
            {label:'قيمة المخزون بسعر البيع:', amount:stockValue, target:'المخزون'},
            {label:'ديون الزبناء', amount:receivablesTotal, target:'الأداءات'},
            {label:'ديون الموردين:', amount:supplierOutstandingTotal, target:'المشتريات'},
            {label:'الصندوق', amount:cashBalanceCentimes/100, target:'الصندوق'},
          ].map(metric=><Pressable key={metric.label} style={dashboard.card} onPress={()=>go(metric.target)}>
            <Text style={dashboard.caption}>{tr(metric.label)}</Text>
            <Text style={dashboard.amount}>{metric.amount.toFixed(2)} DH</Text>
          </Pressable>)}
        </View>
        <View style={[dashboard.card,dashboard.fullCard]}>
          <Text style={dashboard.caption}>{tr('المنتجات')} · {products.length}</Text>
          <Text style={dashboard.caption}>{tr('الزبناء')} · {customers.length}</Text>
          <Text style={dashboard.caption}>{tr('المبيعات المسجلة:')} {sales.length} {tr('عملية')}</Text>
          <Text style={dashboard.caption}>{tr('فواتير غير مسواة')} · {openInvoiceCount}</Text>
          <Text style={dashboard.caption}>{tr('عروض الأسعار')} · {quotes.length}</Text>
          <Text style={dashboard.caption}>{tr('الربح المحتمل إذا تباع المخزون كامل:')} {potentialStockProfit.toFixed(2)} DH</Text>
          <Text style={dashboard.caption}>{tr('المنتجات قليلة المخزون (5 أو أقل):')} {lowStockProducts.length}</Text>
          <Text style={dashboard.caption}>{tr('المنتجات النافدة:')} {outOfStockCount}</Text>
          {lowStockProducts.slice(0,4).map(p=><Text key={p.id} style={dashboard.heading}>{p.name} — {p.qty}</Text>)}
        </View>
        <TextInput value={search} onChangeText={setSearch} placeholder={tr('قلب على قسم...')} placeholderTextColor="#66616e" style={dashboard.search}/>
        <View style={dashboard.cards}>
          {modules.filter(m=>[m.ar,m.en,tr(m.ar)].some(label=>label.toLowerCase().includes(search.trim().toLowerCase()))).map(m=>
            <Pressable key={m.ar} testID={'module-'+m.en.toLowerCase().replace(/[^a-z]+/g,'-')} onPress={()=>go(m.ar)} style={dashboard.card}>
              <Text style={dashboard.accent}>{m.icon}</Text>
              <Text style={dashboard.heading}>{tr(m.ar)}</Text>
            </Pressable>
          )}
        </View>
      </>:screen==='المنتجات'?<>
        <View style={s.panel}><Text style={s.panelTitle}>{editingProductId!==null?tr('تعديل المنتج'):tr('إضافة منتج جديد')}</Text><TextInput testID="product-name" value={name} onChangeText={setName} placeholder={tr("اسم المنتج")} placeholderTextColor="#888" style={s.input}/><View style={s.row}><TextInput value={productReference} onChangeText={setProductReference} placeholder={tr("مرجع المنتج (اختياري)")} placeholderTextColor="#888" style={[s.input,s.half]}/><TextInput value={productBarcode} onChangeText={setProductBarcode} placeholder={tr("الباركود (اختياري)")} placeholderTextColor="#888" style={[s.input,s.half]}/></View><TextInput value={productCategory} onChangeText={setProductCategory} placeholder={tr("الصنف / الفئة (اختياري)")} placeholderTextColor="#888" style={s.input}/><View style={s.row}><TextInput value={productBrand} onChangeText={setProductBrand} placeholder={tr("العلامة التجارية (اختياري)")} placeholderTextColor="#888" style={[s.input,s.half]}/><TextInput value={productUnit} onChangeText={setProductUnit} placeholder={tr("الوحدة (اختياري)")} placeholderTextColor="#888" style={[s.input,s.half]}/></View><TextInput value={productVariant} onChangeText={setProductVariant} placeholder={tr("الموديل / النسخة (اختياري)")} placeholderTextColor="#888" style={s.input}/><View style={s.row}><TextInput testID="product-price" value={price} onChangeText={setPrice} keyboardType="decimal-pad" placeholder={tr("ثمن البيع (DH)")} placeholderTextColor="#888" style={[s.input,s.half]}/><TextInput testID="product-quantity" value={qty} onChangeText={setQty} keyboardType="number-pad" placeholder={tr("الكمية")} placeholderTextColor="#888" style={[s.input,s.half]}/></View><TextInput value={costPrice} onChangeText={setCostPrice} keyboardType="decimal-pad" placeholder={tr("ثمن الشراء / التكلفة (DH)")} placeholderTextColor="#888" style={s.input}/>{photoGallery.length>0?<View style={[s.row,{flexWrap:'wrap',justifyContent:'center'}]}>{photoGallery.map((uri,index)=><View key={index} style={{margin:4,alignItems:'center'}}><Pressable onPress={()=>setPhotoPreview(uri)}><Image source={{uri}} style={{width:72,height:72,borderRadius:9}}/></Pressable><Pressable accessibilityLabel={tr('حذف الصورة')} onPress={()=>setPhotoGallery(current=>removeProductPhoto(current,index))}><Text style={s.delete}>× {tr('حذف الصورة')}</Text></Pressable></View>)}</View>:null}<Pressable disabled={photoGallery.length>=4} style={[s.choice,{borderColor:GOLD,alignItems:'center',opacity:photoGallery.length>=4?0.5:1}]} onPress={pickProductPhoto}><Text style={s.gold}>{tr('إضافة صورة المنتج')} ({photoGallery.length}/4)</Text></Pressable><Pressable style={s.action} testID="product-save" onPress={addProduct}><Text style={s.actionText}>{editingProductId!==null?tr('حفظ التعديلات'):tr('+ إضافة المنتج')}</Text></Pressable></View>
        <View style={[s.panel,{marginTop:12}]}>
          <Text style={s.panelTitle}>{tr('إدخال جماعي للمنتجات')}</Text>
          <Text style={s.panelText}>{tr('كل سطر منتج واحد، والفاصل هو ; أو Tab. الترتيب: الاسم؛ المرجع؛ الباركود؛ الصنف؛ ثمن الشراء؛ ثمن البيع؛ الكمية؛ العلامة التجارية؛ الوحدة؛ الموديل. الحقول الإضافية اختيارية.')}</Text>
          <TextInput value={productBulkText} onChangeText={setProductBulkText} multiline numberOfLines={6} textAlignVertical="top" placeholder={tr('الاسم;المرجع;الباركود;الصنف;ثمن الشراء;ثمن البيع;الكمية;العلامة التجارية;الوحدة;الموديل\nRouteur;R-01;61100001;Réseau;150;220;5;TP-Link;Pièce;Archer C6')} placeholderTextColor="#888" style={[s.input,{minHeight:135,textAlign:'left',marginTop:10}]}/>
          <Pressable style={s.action} onPress={importProductsBulk}><Text style={s.actionText}>{tr("استيراد اللائحة وإضافة المنتجات")}</Text></Pressable>
          <Pressable style={[s.choice,{marginTop:8,borderColor:GOLD,alignItems:'center'}]} onPress={exportProductsCsv}><Text style={s.gold}>{tr("تصدير لائحة المنتجات CSV")}</Text></Pressable>
        </View>
        <Text style={s.section}>{tr("لائحة المنتجات")} ({products.length})</Text><TextInput value={productSearch} onChangeText={value=>{clearImageSearch();setProductSearch(value);}} placeholder={tr("بحث بالاسم أو المرجع أو الباركود أو الصنف...")} placeholderTextColor="#888" style={s.search}/><View style={[s.row,{justifyContent:'flex-end',marginBottom:10}]}><Pressable onPress={searchProductsByImage} disabled={imageSearchBusy} accessibilityRole="button" accessibilityLabel={tr('البحث بالصورة')} style={{minWidth:76,minHeight:44,paddingHorizontal:10,borderRadius:9,borderWidth:1,borderColor:GOLD,backgroundColor:'#211D14',alignItems:'center',justifyContent:'center'}}><Text style={s.gold}>{imageSearchBusy?'…':tr('البحث بالصورة')}</Text></Pressable></View>{imageSearchPreview?<View style={[s.row,{alignItems:'center',marginBottom:10}]}><Image source={{uri:imageSearchPreview}} style={{width:48,height:48,borderRadius:8}}/><View style={{flex:1}}><Text style={s.itemSub}>{imageSearchBusy?tr('البحث عن صور المنتجات'):tr('عدد النتائج:')+' '+imageSearchMatches.length}</Text><Text style={[s.itemSub,{fontSize:10}]}>{tr('النتائج كتقارن الشكل العام والإضاءة ديال الصور المحفوظة.')}</Text></View><Pressable onPress={clearImageSearch}><Text style={s.gold}>{tr('إلغاء البحث بالصورة')}</Text></Pressable></View>:null}{imageSearchActive&&imageSearchMatches.length===0&&!imageSearchBusy?<Text style={s.empty}>{tr('ما لقيناش صور قريبة. زيد صور واضحة للمنتجات وجرب صورة أخرى.')}</Text>:null}{products.length===0?<Text style={s.empty}>{tr("مازال ما زدتي حتى منتج.")}</Text> :visibleProducts.map(p=><View key={p.id} style={s.listItem}>{p.photoData?<Pressable onPress={()=>setPhotoPreview(p.photoData||null)}><Image source={{uri:p.photoData}} style={{width:48,height:48,borderRadius:8}}/></Pressable>:null}<View style={{flex:1}}><Text style={s.itemTitle}>{p.name}</Text><Text style={s.itemSub}>{[p.reference?tr('مرجع: ')+p.reference:'',p.barcode?tr('باركود: ')+p.barcode:'',p.category?tr('الصنف: ')+p.category:'',p.brand?tr('العلامة: ')+p.brand:'',p.unit?tr('الوحدة: ')+p.unit:'',p.variant?tr('الموديل: ')+p.variant:''].filter(Boolean).join(' • ')}</Text><Text style={s.itemSub}>{tr("الكمية:")} {p.qty} • {tr("الشراء:")} {(p.costPrice||0).toFixed(2)} DH • ربح الوحدة: {(p.price-(p.costPrice||0)).toFixed(2)} DH</Text></View><Text style={s.itemPrice}>{p.price.toFixed(2)} DH</Text><Pressable onPress={()=>startEditProduct(p)}><Text style={s.gold}>{tr("تعديل")}</Text></Pressable><Pressable onPress={()=>Alert.alert(tr('حذف المنتج؟'),p.name,[{text:tr('إلغاء'),style:'cancel'},{text:tr('حذف'),style:'destructive',onPress:()=>{setProducts(v=>v.filter(x=>x.id!==p.id));if(editingProductId===p.id)resetProductForm();}}])}><Text style={s.delete}>{tr("حذف")}</Text></Pressable></View>)}
      </>:screen==='الإعدادات'?<>
        <View style={s.panel}>
          <Text style={s.panelTitle}>{tr('اختار اللغة')}</Text>
          <Pressable style={[s.action,{marginBottom:10,backgroundColor:language==='AR'?GOLD:'#292929'}]} onPress={()=>setLanguage('AR')}><Text style={[s.actionText,{color:language==='AR'?'#151515':'#FFF'}]}>العربية {language==='AR'?'✓':''}</Text></Pressable>
          <Pressable style={[s.action,{backgroundColor:language==='FR'?GOLD:'#292929'}]} onPress={()=>setLanguage('FR')}><Text style={[s.actionText,{color:language==='FR'?'#151515':'#FFF'}]}>Français {language==='FR'?'✓':''}</Text></Pressable>
          <Text style={[s.panelText,{marginTop:14}]}>{tr('اللغة المختارة كتتحفظ فالهاتف وكتبقى حتى من بعد ما تسد التطبيق.')}</Text>
        </View>
         <View style={[s.panel,{marginTop:12}]}>
           <Text style={s.panelTitle}>{tr('معلومات الشركة')}</Text>
           {companyProfile.logoData?<Image source={{uri:companyProfile.logoData}} style={{width:88,height:88,borderRadius:12,alignSelf:'center',marginBottom:10}}/>:null}
           <View style={s.row}><Pressable style={[s.choice,{flex:1,borderColor:GOLD}]} onPress={pickCompanyLogo}><Text style={s.gold}>{companyProfile.logoData?tr('تغيير شعار الشركة'):tr('إضافة شعار الشركة')}</Text></Pressable>{companyProfile.logoData?<Pressable style={[s.choice,{flex:1}]} onPress={()=>updateCompanyProfile('logoData','')}><Text style={s.delete}>{tr('حذف الشعار')}</Text></Pressable>:null}</View>
           <TextInput value={companyProfile.name} onChangeText={v=>updateCompanyProfile('name',v)} placeholder={tr('اسم الشركة أو النشاط')} placeholderTextColor="#888" style={s.input}/>
           <TextInput value={companyProfile.phone} onChangeText={v=>updateCompanyProfile('phone',v)} keyboardType="phone-pad" placeholder={tr('الهاتف')} placeholderTextColor="#888" style={s.input}/>
           <TextInput value={companyProfile.email} onChangeText={v=>updateCompanyProfile('email',v)} keyboardType="email-address" autoCapitalize="none" placeholder={tr('البريد الإلكتروني')} placeholderTextColor="#888" style={s.input}/>
           <TextInput value={companyProfile.address} onChangeText={v=>updateCompanyProfile('address',v)} placeholder={tr('العنوان')} placeholderTextColor="#888" style={s.input}/>
           <View style={s.row}><TextInput value={companyProfile.ice} onChangeText={v=>updateCompanyProfile('ice',v)} placeholder="ICE" placeholderTextColor="#888" style={[s.input,s.half]}/><TextInput value={companyProfile.rc} onChangeText={v=>updateCompanyProfile('rc',v)} placeholder="RC" placeholderTextColor="#888" style={[s.input,s.half]}/></View>
           <TextInput value={companyProfile.taxId} onChangeText={v=>updateCompanyProfile('taxId',v)} placeholder="IF" placeholderTextColor="#888" style={s.input}/>
           <TextInput value={companyProfile.bank} onChangeText={v=>updateCompanyProfile('bank',v)} placeholder={tr('البنك')} placeholderTextColor="#888" style={s.input}/>
           <TextInput value={companyProfile.rib} onChangeText={v=>updateCompanyProfile('rib',v)} keyboardType="number-pad" placeholder="RIB" placeholderTextColor="#888" style={s.input}/>
           <Text style={s.note}>{tr('معلومات الشركة كتتحفظ تلقائياً وكتظهر فوثائق PDF.')}</Text>
         </View>
      </>:screen==='المخزون'?<>
        <View style={s.panel}>
          <Text style={s.panelTitle}>{tr('المخازن')}</Text>
          <View style={s.row}>{warehouses.filter(w=>w.active).map(w=><Pressable key={w.id} onPress={()=>{setActiveWarehouseId(w.id);setStockCountInputs({});setTransferTargetId('');setTransferProductId('');}} style={[s.choice,{flex:1},activeWarehouseId===w.id&&s.choiceActive]}><Text style={s.itemTitle}>{w.name}</Text><Text style={s.itemSub}>{w.id}</Text></Pressable>)}</View>
          <TextInput testID="warehouse-name" value={warehouseName} onChangeText={setWarehouseName} placeholder={tr('اسم المخزن الجديد')} placeholderTextColor="#888" style={s.input}/>
          <TextInput value={warehouseAddress} onChangeText={setWarehouseAddress} placeholder={tr('عنوان المخزن (اختياري)')} placeholderTextColor="#888" style={s.input}/>
          <Pressable testID="warehouse-add" style={s.action} onPress={addWarehouse}><Text style={s.actionText}>{tr('+ إضافة مخزن')}</Text></Pressable>
          {warehouses.map(warehouse=><View key={warehouse.id} style={[s.row,{alignItems:'center'}]}>
            <Text style={[s.itemSub,{flex:1}]}>{warehouse.name} · {tr(warehouse.active?'مخزن نشيط':'مخزن موقوف')}</Text>
            <Pressable testID={warehouse.active?'warehouse-deactivate':'warehouse-reactivate'} style={s.choice}
              onPress={()=>warehouse.active?Alert.alert(tr('توقيف المخزن؟'),warehouse.name,[
                {text:tr('إلغاء'),style:'cancel'},
                {text:tr('تأكيد'),onPress:()=>changeWarehouseStatus(warehouse)},
              ]):changeWarehouseStatus(warehouse)}>
              <Text style={s.gold}>{tr(warehouse.active?'توقيف المخزن':'تفعيل المخزن')}</Text>
            </Pressable>
          </View>)}
        </View>
        <View style={s.panel}>
          <Text style={s.panelTitle}>{tr('تحويل بين المخازن')}</Text>
          <Text style={s.note}>{tr('المخزن المصدر:')} {warehouses.find(w=>w.id===activeWarehouseId)?.name||activeWarehouseId}</Text>
          <Text style={s.fieldLabel}>{tr('اختار المنتج')}</Text>
          {products.map(p=><Pressable key={p.id} onPress={()=>setTransferProductId(String(p.id))} style={[s.choice,transferProductId===String(p.id)&&s.choiceActive]}><Text style={s.itemTitle}>{p.name} — {warehouseStock(stockMovements,String(p.id),activeWarehouseId)}</Text></Pressable>)}
          <Text style={s.fieldLabel}>{tr('المخزن المستهدف')}</Text>
          {warehouses.filter(w=>w.active&&w.id!==activeWarehouseId).map(w=><Pressable key={w.id} onPress={()=>setTransferTargetId(w.id)} style={[s.choice,transferTargetId===w.id&&s.choiceActive]}><Text style={s.itemTitle}>{w.name}</Text></Pressable>)}
          <TextInput value={transferQuantity} onChangeText={setTransferQuantity} keyboardType="decimal-pad" placeholder={tr('الكمية المراد تحويلها')} placeholderTextColor="#888" style={s.input}/>
          <Pressable style={s.action} onPress={addWarehouseTransfer}><Text style={s.actionText}>{tr('تأكيد التحويل')}</Text></Pressable>
        </View>
        <View style={s.summary}>
          <Text style={s.summaryText}>{tr("المخزن المحدد:")} {warehouses.find(w=>w.id===activeWarehouseId)?.name||activeWarehouseId}</Text>
          <Text style={s.summaryText}>{tr("عدد حركات المخزون:")} {stockMovements.filter(m=>m.warehouseId===activeWarehouseId).length}</Text>
          <Text style={s.summaryText}>{tr("إجمالي الكميات الحالية:")} {products.reduce((sum,p)=>sum+p.qty,0)}</Text>
          <Text style={s.summaryText}>{tr("المنتجات اللي خاصها الجرد:")} {products.length}</Text>
        </View>
        <View style={s.panel}>
          <Text style={s.panelTitle}>{tr('جرد فعلي للمخزون')}</Text>
          <Text style={s.panelText}>{tr('دخل الكمية اللي لقيتي فعلياً فكل منتج، ومن بعد أكد الجرد. التطبيق غادي يسجل غير الفرق فحركات المخزون، بلا ما يمسح الحركات السابقة.')}</Text>
          {products.map(p=><View key={p.id} style={[s.row,{alignItems:'center',marginTop:8}]}><View style={{flex:1}}><Text style={s.itemTitle}>{p.name}</Text><Text style={s.itemSub}>{tr("المسجل:")} {warehouseStock(stockMovements,String(p.id),activeWarehouseId)} • {tr("المرجع:")} {p.reference||"—"}</Text></View><TextInput value={stockCountInputs[activeWarehouseId+':'+String(p.id)]??String(warehouseStock(stockMovements,String(p.id),activeWarehouseId))} onChangeText={v=>setStockCountInputs(current=>({...current,[activeWarehouseId+':'+String(p.id)]:v}))} keyboardType="decimal-pad" placeholder={tr("الفعلي")} placeholderTextColor="#888" style={[s.input,{width:90,textAlign:'center'}]}/></View>)}
          <Pressable style={s.action} onPress={()=>{
            try{
              const lines=products.map(p=>({productId:String(p.id),countedQuantity:Number((stockCountInputs[activeWarehouseId+':'+String(p.id)]??String(warehouseStock(stockMovements,String(p.id),activeWarehouseId))).replace(',','.'))}));
              const count=createStockCount({id:'count-'+Date.now(),warehouseId:activeWarehouseId,createdAt:new Date().toISOString(),lines},stockMovements);
              const next=applyStockCount(count,stockMovements);
              setStockMovements(next);
              setProducts(current=>current.map(p=>({...p,qty:warehouses.reduce((sum,w)=>sum+warehouseStock(next,String(p.id),w.id),0)})));
              setStockCountInputs({});
              Alert.alert(tr('تم الجرد'),tr('تسجل الجرد بنجاح. عدد التسويات: ')+count.lines.filter(line=>line.difference!==0).length);
            }catch(error){Alert.alert(tr('تعذر إتمام الجرد'),error instanceof Error?tr(error.message):tr('راجع الكميات وحاول من جديد.'));}
          }}><Text style={s.actionText}>{tr("تأكيد الجرد وتسجيل الفروقات")}</Text></Pressable>
        </View>
        <Text style={s.section}>{tr("سجل حركات المخزون")} ({stockMovements.filter(m=>m.warehouseId===activeWarehouseId).length})</Text>
        {stockMovements.filter(m=>m.warehouseId===activeWarehouseId).slice().reverse().slice(0,100).map(m=>{const p=products.find(x=>String(x.id)===m.productId);const sign=['sale','return_out','transfer_out'].includes(m.kind)||(m.kind==='adjustment'&&m.quantity<0)?'−':'+';return <View key={m.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{p?.name||tr('منتج محذوف')} • {m.kind}</Text><Text style={s.itemSub}>{m.note||m.reference||m.createdAt}</Text><Text style={s.itemSub}>{m.createdAt}</Text></View><Text style={s.itemPrice}>{sign}{Math.abs(m.quantity)}</Text></View>;})}
        {stockMovements.filter(m=>m.warehouseId===activeWarehouseId).length===0&&<Text style={s.empty}>{tr("مازال ما تسجلات حتى حركة مخزون.")}</Text>}
      </>:screen==='الموردون'?<><View style={s.panel}><Text style={s.panelTitle}>{tr(editingSupplierId!==null?'تعديل المورد':'إضافة مورد')}</Text><TextInput testID="supplier-name" value={supplierName} onChangeText={setSupplierName} placeholder={tr("اسم المورد")} placeholderTextColor="#888" style={s.input}/><TextInput value={supplierPhone} onChangeText={setSupplierPhone} keyboardType="phone-pad" placeholder={tr("الهاتف (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={supplierAddress} onChangeText={setSupplierAddress} placeholder={tr("العنوان (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={supplierIce} onChangeText={setSupplierIce} placeholder={tr("ICE (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={supplierRc} onChangeText={setSupplierRc} placeholder={tr("RC (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={supplierIf} onChangeText={setSupplierIf} placeholder={tr("IF (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={supplierCreditLimit} onChangeText={setSupplierCreditLimit} keyboardType="decimal-pad" placeholder={tr("سقف الدين (DH، اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={supplierPaymentDays} onChangeText={setSupplierPaymentDays} keyboardType="number-pad" placeholder={tr("أجل الأداء بالأيام (اختياري)")} placeholderTextColor="#888" style={s.input}/>{editingSupplierId===null&&<TextInput value={supplierOpeningBalance} onChangeText={setSupplierOpeningBalance} keyboardType="decimal-pad" placeholder={tr("الرصيد الافتتاحي للمورد (DH، اختياري)")} placeholderTextColor="#888" style={s.input}/>}<Pressable style={s.action} testID="supplier-save" onPress={addSupplier}><Text style={s.actionText}>{tr(editingSupplierId!==null?'حفظ التعديلات':'+ إضافة المورد')}</Text></Pressable>{editingSupplierId!==null&&<Pressable style={s.choice} onPress={()=>{setEditingSupplierId(null);setSupplierName('');setSupplierPhone('');setSupplierAddress('');setSupplierIce('');setSupplierRc('');setSupplierIf('');setSupplierCreditLimit('');setSupplierPaymentDays('');setSupplierOpeningBalance('');}}><Text style={s.gold}>{tr('إلغاء')}</Text></Pressable>}</View><Text style={s.section}>{tr("لائحة الموردين")} ({suppliers.length})</Text>{suppliers.map(x=><View key={x.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{x.name}</Text><Text style={s.itemSub}>{[x.phone,x.address,x.ice?tr('ICE: ')+x.ice:'',x.rc?tr('RC: ')+x.rc:'',x.ifNumber?tr('IF: ')+x.ifNumber:'',x.creditLimitCentimes!==undefined?tr('سقف الدين:')+' '+(x.creditLimitCentimes/100).toFixed(2)+' DH':'',x.paymentDelayDays!==undefined?tr('أجل الأداء:')+' '+x.paymentDelayDays+' '+tr('يوم'):'',(x.openingBalanceCentimes||0)>0?tr('الرصيد الافتتاحي المتبقي:')+' '+(Math.max(0,(x.openingBalanceCentimes||0)-(supplierBalances.find(row=>row.supplierName===x.name)?.openingBalancePaidCentimes||0))/100).toFixed(2)+' DH':'' ].filter(Boolean).join(' • ')||tr("لا توجد معلومات إضافية")}</Text>{(x.openingBalanceCentimes||0)>0&&<Pressable onPress={()=>{const paid=supplierBalances.find(row=>row.supplierName===x.name)?.openingBalancePaidCentimes||0;const due=Math.max(0,(x.openingBalanceCentimes||0)-paid);if(due>0){setSupplierPaymentOpeningSupplierId(x.id);setSupplierPaymentPurchaseId(null);setSupplierPaymentAmount((due/100).toFixed(2));setScreen('المشتريات');}}}><Text style={s.gold}>{tr('أداء الرصيد الافتتاحي')}</Text></Pressable>}</View><Pressable testID="supplier-contact-history" onPress={()=>setHistoryContact({id:x.id,name:x.name,type:'supplier'})}><Text style={s.gold}>{tr('سجل التواصل')}</Text></Pressable><Pressable onPress={()=>exportSupplierStatement(x.name)}><Text style={s.gold}>{tr('كشف الحساب')}</Text></Pressable><Pressable onPress={()=>{setEditingSupplierId(x.id);setSupplierName(x.name);setSupplierPhone(x.phone||'');setSupplierAddress(x.address||'');setSupplierIce(x.ice||'');setSupplierRc(x.rc||'');setSupplierIf(x.ifNumber||'');setSupplierCreditLimit(x.creditLimitCentimes===undefined?'':(x.creditLimitCentimes/100).toFixed(2));setSupplierPaymentDays(x.paymentDelayDays===undefined?'':String(x.paymentDelayDays));}}><Text style={s.gold}>{tr('تعديل')}</Text></Pressable><Pressable onPress={()=>Alert.alert(tr('حذف المورد؟'),x.name,[{text:tr('إلغاء'),style:'cancel'},{text:tr('حذف'),style:'destructive',onPress:()=>removeSupplier(x)}])}><Text style={s.delete}>{tr("حذف")}</Text></Pressable></View>)}</>
      :screen==='الزبناء'?<><View style={s.panel}><Text style={s.panelTitle}>{tr(editingCustomerId!==null?'تعديل الزبون':'إضافة زبون')}</Text><TextInput testID="customer-name" value={customer} onChangeText={setCustomer} placeholder={tr("اسم الزبون")} placeholderTextColor="#888" style={s.input}/><TextInput value={customerPhone} onChangeText={setCustomerPhone} keyboardType="phone-pad" placeholder={tr("الهاتف / WhatsApp (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={customerAddress} onChangeText={setCustomerAddress} placeholder={tr("العنوان (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={customerIce} onChangeText={setCustomerIce} placeholder={tr("ICE (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={customerRc} onChangeText={setCustomerRc} placeholder={tr("RC (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={customerIf} onChangeText={setCustomerIf} placeholder={tr("IF (اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={customerCreditLimit} onChangeText={setCustomerCreditLimit} keyboardType="decimal-pad" placeholder={tr("سقف الدين (DH، اختياري)")} placeholderTextColor="#888" style={s.input}/><TextInput value={customerPaymentDays} onChangeText={setCustomerPaymentDays} keyboardType="number-pad" placeholder={tr("أجل الأداء بالأيام (اختياري)")} placeholderTextColor="#888" style={s.input}/>{editingCustomerId===null&&<TextInput value={customerOpeningBalance} onChangeText={setCustomerOpeningBalance} keyboardType="decimal-pad" placeholder={tr("رصيد افتتاحي مستحق (DH، اختياري)")} placeholderTextColor="#888" style={s.input}/>}<Pressable style={s.action} testID="customer-save" onPress={addCustomer}><Text style={s.actionText}>{tr(editingCustomerId!==null?'حفظ التعديلات':'+ إضافة الزبون')}</Text></Pressable>{editingCustomerId!==null&&<Pressable style={s.choice} onPress={()=>{setEditingCustomerId(null);setCustomer('');setCustomerPhone('');setCustomerAddress('');setCustomerIce('');setCustomerRc('');setCustomerIf('');setCustomerCreditLimit('');setCustomerPaymentDays('');setCustomerOpeningBalance('');}}><Text style={s.gold}>{tr('إلغاء')}</Text></Pressable>}</View><Text style={s.section}>{tr("لائحة الزبناء")} ({customers.length})</Text><View style={[s.summary,{marginTop:10}]}><Text style={s.summaryText}>{tr("إجمالي ديون الزبناء:")} {(customerBalances.reduce((sum,x)=>sum+x.outstandingCentimes,0)/100).toFixed(2)} DH</Text><Text style={s.summaryText}>{tr("الفواتير المفتوحة:")} {customerBalances.filter(x=>x.outstandingCentimes>0).length}</Text></View>{customers.map(c=>{const balance=balanceFor(c.name);return <View key={c.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{c.name}</Text><Text style={s.itemSub}>{[c.phone,c.address,c.ice?'ICE: '+c.ice:'',c.rc?'RC: '+c.rc:'',c.ifNumber?'IF: '+c.ifNumber:'',c.creditLimitCentimes!==undefined?tr('سقف الدين:')+' '+(c.creditLimitCentimes/100).toFixed(2)+' DH':'',c.paymentDelayDays!==undefined?tr('أجل الأداء:')+' '+c.paymentDelayDays+' '+tr('يوم'):''].filter(Boolean).join(' • ')}</Text><Text style={s.itemSub}>{tr("الفواتير:")} {balance?.invoiceCount||0} • {tr("المتبقي:")} {((balance?.outstandingCentimes||0)/100).toFixed(2)} DH</Text>{(balance?.openingBalanceCentimes||0)>0&&<Text style={s.itemSub}>{tr('الرصيد الافتتاحي المتبقي:')} {(((balance?.openingBalanceCentimes||0)-(balance?.openingBalancePaidCentimes||0))/100).toFixed(2)} DH</Text>}{(balance?.customerCreditCentimes||0)>0&&<Text style={s.itemSub}>{tr('رصيد لصالح الزبون:')} {((balance?.customerCreditCentimes||0)/100).toFixed(2)} DH</Text>}</View><Pressable testID="customer-contact-history" onPress={()=>setHistoryContact({id:c.id,name:c.name,type:'customer'})}><Text style={s.gold}>{tr('سجل التواصل')}</Text></Pressable><Pressable onPress={()=>exportCustomerStatement(c.name)}><Text style={s.gold}>{tr('كشف الحساب')}</Text></Pressable><Pressable onPress={()=>{setEditingCustomerId(c.id);setCustomerOpeningBalance('');setCustomer(c.name);setCustomerPhone(c.phone||'');setCustomerAddress(c.address||'');setCustomerIce(c.ice||'');setCustomerRc(c.rc||'');setCustomerIf(c.ifNumber||'');setCustomerCreditLimit(c.creditLimitCentimes===undefined?'':(c.creditLimitCentimes/100).toFixed(2));setCustomerPaymentDays(c.paymentDelayDays===undefined?'':String(c.paymentDelayDays));}}><Text style={s.gold}>{tr('تعديل')}</Text></Pressable><Pressable onPress={()=>Alert.alert(tr('حذف الزبون؟'),c.name,[{text:tr('إلغاء'),style:'cancel'},{text:tr('حذف'),style:'destructive',onPress:()=>removeCustomer(c)}])}><Text style={s.delete}>{tr('حذف')}</Text></Pressable></View>;})}{customers.length===0&&<Text style={s.empty}>{tr("مازال ما زدتي حتى زبون.")}</Text>}</>
      :screen==='نقطة البيع'?<PosWorkspace language={language} warehouseId={activeWarehouseId} parkedSales={parkedSales} onParkedSalesChange={setParkedSales} products={products.map(p=>({...p,qty:warehouseStock(stockMovements,String(p.id),activeWarehouseId)}))} customers={customers} bankAccounts={bankAccounts.map(account=>({id:account.id,name:account.name,balance:calculateBankBalance(account,bankTransfers,payments,supplierPayments,bankOutflows)/100}))} creditByCustomer={Object.fromEntries(customerBalances.map(balance=>[balance.customerName,balance.customerCreditCentimes/100]))} outstandingByCustomer={Object.fromEntries(customerBalances.map(balance=>[balance.customerName,balance.outstandingCentimes/100]))} onCheckout={checkoutPos}/>
      :screen==='المبيعات'?<><View style={s.panel}><Text style={s.panelTitle}>{tr('تسجيل عملية بيع')}</Text><Text style={s.fieldLabel}>{tr('اختار المنتج (ضغط عليه)')}</Text>{products.map(p=><Pressable key={p.id} onPress={()=>setSaleProduct(String(p.id))} style={[s.choice,saleProduct===String(p.id)&&s.choiceActive]}><Text style={s.itemTitle}>{p.name} — {p.price.toFixed(2)} DH ({tr('متوفر:')} {p.qty})</Text></Pressable>)}{products.length===0&&<Text style={s.empty}>{tr('زيد منتجات أولاً.')}</Text>}<Text style={s.fieldLabel}>{tr('اختار الزبون')}</Text>{customers.map(c=><Pressable key={c.id} onPress={()=>setSaleCustomer(String(c.id))} style={[s.choice,saleCustomer===String(c.id)&&s.choiceActive]}><Text style={s.itemTitle}>{c.name}</Text></Pressable>)}{customers.length===0&&<Text style={s.empty}>{tr('زيد زبناء أولاً.')}</Text>}<TextInput value={saleQty} onChangeText={setSaleQty} keyboardType="number-pad" placeholder={tr('الكمية')} placeholderTextColor="#888" style={s.input}/><Text style={s.fieldLabel}>{tr('طريقة الأداء')}</Text><View style={s.row}>{(['نقداً','بطاقة','تحويل'] as const).map(method=><Pressable key={method} onPress={()=>setSalePaymentMethod(method)} style={[s.choice,{flex:1},salePaymentMethod===method&&s.choiceActive]}><Text style={s.itemTitle}>{tr(method)}</Text></Pressable>)}</View>{salePaymentMethod!=='نقداً'&&<View><Text style={s.fieldLabel}>{tr('الحساب البنكي')}</Text>{bankAccounts.map(account=><Pressable key={account.id} onPress={()=>setSaleBankAccountId(account.id)} style={[s.choice,saleBankAccountId===account.id&&s.choiceActive]}><Text style={s.itemTitle}>{account.name} • {(calculateBankBalance(account,bankTransfers,payments,supplierPayments,bankOutflows)/100).toFixed(2)} DH</Text></Pressable>)}{bankAccounts.length===0&&<Text style={s.note}>{tr('أضف حساباً بنكياً من شاشة الصندوق أولاً.')}</Text>}</View>}<Pressable style={s.action} onPress={addSale}><Text style={s.actionText}>{tr('تأكيد البيع وتحديث المخزون')}</Text></Pressable></View><Text style={s.section}>{tr('سجل المبيعات')} ({sales.length})</Text><Pressable style={[s.choice,{marginBottom:10,borderColor:GOLD,alignItems:'center'}]} onPress={exportSalesCsv}><Text style={s.gold}>{tr('تصدير سجل المبيعات CSV')}</Text></Pressable>{sales.map(x=><View key={x.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{x.productName} × {x.qty}</Text><Text style={s.itemSub}>{x.customerName} • {x.date} • {tr(x.paymentMethod||'غير محدد')}</Text></View><Text style={s.itemPrice}>{x.total.toFixed(2)} DH</Text></View>)}{sales.length===0&&<Text style={s.empty}>{tr('مازال ما تسجلات حتى عملية بيع.')}</Text>}</>
      :screen==='طلبات الأثمان'?<SupplierRfqWorkspace language={language} products={products} suppliers={suppliers}
        requests={supplierRfqs} onChange={setSupplierRfqs} onConvert={convertSupplierRfq} onPdf={exportPdf}/>
      :screen==='المشتريات'?<><View style={s.panel}><Text style={s.panelTitle}>{tr('تسجيل شراء وإضافة للمخزون')}</Text><Text style={s.fieldLabel}>{tr('المنتج')}</Text>{products.map(p=><Pressable key={p.id} onPress={()=>setPurchaseProduct(String(p.id))} style={[s.choice,purchaseProduct===String(p.id)&&s.choiceActive]}><Text style={s.itemTitle}>{p.name}</Text></Pressable>)}<Text style={s.fieldLabel}>{tr('المورد')}</Text>{suppliers.map(x=><Pressable key={x.id} onPress={()=>setPurchaseSupplier(String(x.id))} style={[s.choice,purchaseSupplier===String(x.id)&&s.choiceActive]}><Text style={s.itemTitle}>{x.name}</Text></Pressable>)}<View style={s.row}><TextInput testID="purchase-quantity" value={purchaseQty} onChangeText={setPurchaseQty} keyboardType="number-pad" placeholder={tr("الكمية")} placeholderTextColor="#888" style={[s.input,s.half]}/><TextInput testID="purchase-unit-cost" value={purchaseCost} onChangeText={setPurchaseCost} keyboardType="decimal-pad" placeholder={tr('ثمن الوحدة')} placeholderTextColor="#888" style={[s.input,s.half]}/></View><TextInput value={purchasePaidNow} onChangeText={setPurchasePaidNow} keyboardType="decimal-pad" placeholder={tr('المؤدى الآن DH')} placeholderTextColor="#888" style={s.input}/><Text style={s.fieldLabel}>{tr('طريقة أداء الشراء')}</Text><View style={s.row}>{(['نقداً','بطاقة','تحويل'] as const).map(method=><Pressable key={method} onPress={()=>setPurchasePaidMethod(method)} style={[s.choice,{flex:1},purchasePaidMethod===method&&s.choiceActive]}><Text style={s.itemTitle}>{tr(method)}</Text></Pressable>)}</View>{Number(purchasePaidNow.replace(',','.'))>0&&purchasePaidMethod!=='نقداً'&&<View><Text style={s.fieldLabel}>{tr('الحساب البنكي')}</Text>{bankAccounts.map(account=><Pressable key={account.id} onPress={()=>setPurchaseBankAccountId(account.id)} style={[s.choice,purchaseBankAccountId===account.id&&s.choiceActive]}><Text style={s.itemTitle}>{account.name} • {(calculateBankBalance(account,bankTransfers,payments,supplierPayments,bankOutflows)/100).toFixed(2)} DH</Text></Pressable>)}{bankAccounts.length===0&&<Text style={s.note}>{tr('أضف حساباً بنكياً من شاشة الصندوق أولاً.')}</Text>}</View>}<Text style={s.note}>{tr('دخل المؤدى الآن؛ الصفر يعني أن المبلغ كامل باقي للمورد.')}</Text><Text style={s.panelText}>{tr('المشتريات القديمة بلا سجل أداء محسوبَة مؤداة لتجنب إنشاء دين غير مؤكد.')}</Text><Pressable style={s.action} onPress={()=>addPurchase('purchase')}><Text style={s.actionText}>{tr('تأكيد الشراء')}</Text></Pressable>
        <Pressable testID="supplier-order-add-line" style={s.choice} onPress={addSupplierOrderLine}>
          <Text style={s.gold}>{tr('زيد المنتج لطلب المورد')}</Text>
        </Pressable>
        {supplierOrderDraft.map(line=><View key={line.productId} style={s.listItem}>
          <Text style={[s.itemSub,{flex:1}]}>{line.productName} × {line.qty} · {(line.qty*line.unitCost).toFixed(2)} DH</Text>
          <Pressable onPress={()=>setSupplierOrderDraft(current=>current.filter(item=>item.productId!==line.productId))}>
            <Text style={s.delete}>{tr('حذف')}</Text>
          </Pressable>
        </View>)}
        <Pressable testID="supplier-order-save" style={s.choice} onPress={saveSupplierOrder}>
          <Text style={s.gold}>{tr('سجل طلب شراء')}</Text>
        </Pressable>
      </View>
      {supplierOrders.length>0&&<View style={s.panel}>
        <Text style={s.panelTitle}>{tr('طلبات الموردين')}</Text>
        {supplierOrders.map(order=>{
          const receipts=purchases.filter(item=>item.supplierOrderId===order.id);
          const lines=supplierOrderLines(order);
          const total=lines.reduce((sum,line)=>sum+line.qty*line.unitCost,0);
          const supplier=suppliers.find(item=>item.id===order.supplierId);
          const warehouse=warehouses.find(item=>item.id===activeWarehouseId);
          const pendingLines=lines.filter(line=>remainingOrderQuantity(order,line)>0);
          const groups=[...new Set(receipts.flatMap(item=>item.receiptGroupId===undefined?[]:[item.receiptGroupId]))];
          return <View key={order.id} style={s.choice}>
            <Text style={s.itemTitle}>BCF-{order.id} · {supplier?.name}</Text>
            <Text style={s.itemSub}>{total.toFixed(2)} DH · {order.date}</Text>
            <Pressable onPress={()=>exportPdf(tr('طلب شراء'),supplier?.name||'',
              ['BCF-'+order.id,...lines.map(line=>line.productName+' × '+line.qty+' · '+line.unitCost.toFixed(2)+' DH')],total)}>
              <Text style={s.gold}>PDF</Text>
            </Pressable>
            {groups.map(groupId=>{
              const items=receipts.filter(item=>item.receiptGroupId===groupId);
              return <View key={groupId}><Pressable testID="grouped-receipt-pdf" onPress={()=>exportPdf(
                tr('سند الاستلام'),supplier?.name||'',['BR-'+groupId,'BCF-'+order.id,
                  ...items.map(item=>item.productName+' × '+item.qty+' · '+item.total.toFixed(2)+' DH')],
                items.reduce((sum,item)=>sum+item.total,0))}>
                <Text style={s.gold}>{tr('سند الاستلام')} · BR-{groupId} · PDF</Text>
              </Pressable>{supplierInvoiceFields(items[0])}</View>;
            })}
            {batchReceipt?.orderId===order.id?<View style={s.choice}>
              <Text style={s.itemSub}>{warehouse?.name||activeWarehouseId}</Text>
              {pendingLines.map(line=><View key={line.productId}>
                <Text style={s.itemTitle}>{line.productName} · {tr('باقي')} {remainingOrderQuantity(order,line)}</Text>
                <TextInput value={batchReceipt.quantities[line.productId]??''} keyboardType="number-pad"
                  accessibilityLabel={line.productName} style={s.input}
                  onChangeText={value=>setBatchReceipt(current=>current&&({...current,quantities:{...current.quantities,[line.productId]:value}}))}/>
              </View>)}
              <Pressable testID="grouped-receipt-confirm" style={s.action} onPress={()=>receiveSupplierBatch(order)}>
                <Text style={s.actionText}>{tr('تأكيد')}</Text>
              </Pressable>
              <Pressable style={s.choice} onPress={()=>setBatchReceipt(null)}><Text style={s.gold}>{tr('إلغاء')}</Text></Pressable>
            </View>:pendingLines.length>1&&<Pressable testID="grouped-receipt-open" style={s.action}
              onPress={()=>{setReceivingLine(null);setBatchReceipt({orderId:order.id,quantities:Object.fromEntries(
                pendingLines.map(line=>[line.productId,String(remainingOrderQuantity(order,line))]))});}}>
              <Text style={s.actionText}>{tr('استلام عدة منتجات')}</Text>
            </Pressable>}
            {lines.map(line=>{
              const lineReceipts=receiptsForOrderLine(order,line.productId);
              const received=lineReceipts.reduce((sum,item)=>sum+item.qty,0);
              const remaining=Math.max(0,line.qty-received);
              return <View key={line.productId} style={s.choice}>
                <Text style={s.itemTitle}>{line.productName} × {line.qty}</Text>
                <Text testID="supplier-order-progress" style={s.itemSub}>
                  {tr('الكمية المستلمة')} {received}/{line.qty} · {tr('باقي')} {remaining}
                </Text>
                {lineReceipts.filter(item=>item.receiptGroupId===undefined).map(receipt=><View key={receipt.id}><Pressable testID="supplier-order-received"
                  onPress={()=>exportPdf(tr('سند الاستلام'),receipt.supplierName,
                  ['BR-'+receipt.id,'BCF-'+order.id,receipt.productName+' × '+receipt.qty],receipt.total)}>
                  <Text style={s.gold}>{tr('سند الاستلام')} · BR-{receipt.id} · PDF</Text>
                </Pressable>{supplierInvoiceFields(receipt)}</View>)}
                {remaining>0&&batchReceipt?.orderId!==order.id&&(
                  receivingLine?.orderId===order.id&&receivingLine?.productId===line.productId?<View>
                    <Text style={s.itemSub}>{warehouse?.name||activeWarehouseId}</Text>
                    <TextInput testID="supplier-receipt-quantity" value={receiptQuantity} onChangeText={setReceiptQuantity}
                      accessibilityLabel={tr('الكمية المستلمة')} keyboardType="number-pad" style={s.input}/>
                    <Pressable testID="supplier-receipt-confirm" style={s.action}
                      onPress={()=>addPurchase('receipt',order,line,Number(receiptQuantity))}>
                      <Text style={s.actionText}>{tr('تأكيد')}</Text>
                    </Pressable>
                    <Pressable style={s.choice} onPress={()=>setReceivingLine(null)}><Text style={s.gold}>{tr('إلغاء')}</Text></Pressable>
                  </View>:<Pressable testID="supplier-order-receive" style={s.action}
                    onPress={()=>{setReceivingLine({orderId:order.id,productId:line.productId});setReceiptQuantity(String(remaining));}}>
                    <Text style={s.actionText}>{tr('استلام طلب الشراء')}</Text>
                  </Pressable>
                )}
              </View>;
            })}
          </View>;
        })}
      </View>}<Text style={s.section}>{tr('سجل المشتريات')} ({purchases.length})</Text>{(selectedSupplierPaymentPurchase||selectedSupplierOpening)&&<View style={[s.panel,{marginBottom:12}]}><Text style={s.panelTitle}>{tr('أداء المورد')} • {selectedSupplierOpening?.name||selectedSupplierPaymentPurchase?.supplierName}</Text><Text style={s.panelText}>{tr('الدين المتبقي:')} {selectedSupplierOpening?Math.max(0,((selectedSupplierOpening.openingBalanceCentimes||0)-(supplierBalances.find(row=>row.supplierName===selectedSupplierOpening.name)?.openingBalancePaidCentimes||0))/100).toFixed(2):outstandingForPurchase(selectedSupplierPaymentPurchase!).toFixed(2)} DH</Text><TextInput value={supplierPaymentAmount} onChangeText={setSupplierPaymentAmount} keyboardType="decimal-pad" placeholder={tr('مبلغ الأداء DH')} placeholderTextColor="#888" style={s.input}/><View style={s.row}>{(['نقداً','تحويل','شيك'] as const).map(method=><Pressable key={method} onPress={()=>setSupplierPaymentMethod(method)} style={[s.choice,{flex:1},supplierPaymentMethod===method&&s.choiceActive]}><Text style={s.itemTitle}>{tr(method)}</Text></Pressable>)}</View>{supplierPaymentMethod==='شيك'&&<TextInput value={supplierPaymentReference} onChangeText={setSupplierPaymentReference} placeholder={tr('مرجع الشيك')} placeholderTextColor="#888" style={s.input}/>}{supplierPaymentMethod==='تحويل'&&<View><Text style={s.fieldLabel}>{tr('الحساب البنكي')}</Text>{bankAccounts.map(account=><Pressable key={account.id} onPress={()=>setSupplierPaymentBankAccountId(account.id)} style={[s.choice,supplierPaymentBankAccountId===account.id&&s.choiceActive]}><Text style={s.itemTitle}>{account.name} • {(calculateBankBalance(account,bankTransfers,payments,supplierPayments,bankOutflows)/100).toFixed(2)} DH</Text></Pressable>)}</View>}<View style={s.row}><Pressable style={[s.action,{flex:1}]} onPress={addSupplierPayment}><Text style={s.actionText}>{tr('تأكيد الأداء')}</Text></Pressable><Pressable style={[s.choice,{marginTop:3}]} onPress={()=>{setSupplierPaymentPurchaseId(null);setSupplierPaymentOpeningSupplierId(null);}}><Text style={s.gold}>{tr('إلغاء')}</Text></Pressable></View></View>}{purchases.map(x=>{const due=outstandingForPurchase(x);return <View key={x.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{x.productName} × {x.qty}</Text><Text style={s.itemSub}>{x.supplierName} • {x.date} • {tr('المتبقي:')} {due.toFixed(2)} DH</Text><Text style={s.itemSub}>{tr('المدفوع:')} {(supplierPurchaseTotal(x)-due).toFixed(2)} DH</Text>{dueDateForPurchase(x)&&<Text style={s.itemSub}>{tr('تاريخ الاستحقاق')}: {dueDateForPurchase(x)}</Text>}{supplierPayments.filter(payment=>payment.purchaseId===x.id).map(payment=><Text key={payment.id} style={s.itemSub}>{tr('دفعة:')} {payment.amount.toFixed(2)} DH • {payment.date} • {tr(payment.method)}{payment.reference?' • '+payment.reference:''}</Text>)}</View><Text style={s.itemPrice}>{supplierPurchaseTotal(x).toFixed(2)} DH</Text>{due>0&&<Pressable onPress={()=>{setSupplierPaymentPurchaseId(x.id);setSupplierPaymentOpeningSupplierId(null);setSupplierPaymentAmount(due.toFixed(2));setSupplierPaymentReference('');}}><Text style={s.gold}>{tr('أداء')}</Text></Pressable>}<Pressable onPress={()=>exportPdf('Bon d’achat',x.supplierName,[`${x.productName} × ${x.qty} — ${x.unitCost.toFixed(2)} DH / unité`,tr('المدفوع:')+' '+(supplierPurchaseTotal(x)-due).toFixed(2)+' DH',tr('الدين المتبقي:')+' '+due.toFixed(2)+' DH'],supplierPurchaseTotal(x))}><Text style={s.gold}>PDF</Text></Pressable></View>})}</>
      :screen==='المصاريف'?<>
        <View style={s.panel}>
          <Text style={s.panelTitle}>{tr('إضافة مصروف')}</Text>
          <TextInput testID="expense-title" value={expenseTitle} onChangeText={setExpenseTitle}
            placeholder={tr('وصف المصروف')} placeholderTextColor="#888" style={s.input}/>
          <TextInput testID="expense-amount" value={expenseAmount} onChangeText={setExpenseAmount} keyboardType="decimal-pad"
            placeholder={tr('المبلغ DH')} placeholderTextColor="#888" style={s.input}/>
          <TextInput testID="expense-category" value={expenseCategory} onChangeText={setExpenseCategory}
            placeholder={tr('صنف المصروف (اختياري)')} placeholderTextColor="#888" style={s.input}/>
          <View style={s.row}>
            {([{value:null,label:'مصروف عادي'},{value:'weekly',label:'أسبوعي'},{value:'monthly',label:'شهري'}] as const).map(item=>
              <Pressable key={item.label} testID={'expense-frequency-'+(item.value??'once')} onPress={()=>setExpenseFrequency(item.value)}
                style={[s.choice,{flex:1},expenseFrequency===item.value&&s.choiceActive]}><Text style={s.itemTitle}>{tr(item.label)}</Text></Pressable>)}
          </View>
          {expenseFrequency?<><Text style={s.note}>{tr('سجّل الأداء النقدي من القائمة عند حلول الموعد.')}</Text>
            <TextInput testID="expense-start" value={expenseStart} onChangeText={setExpenseStart} placeholder={todayForExpenses}
              accessibilityLabel={tr('تاريخ أول موعد')} placeholderTextColor="#888" style={s.input}/></>:<>
<Text style={s.fieldLabel}>{tr('طريقة أداء المصروف')}</Text><View style={s.row}>{(['نقداً','بطاقة','تحويل'] as const).map(method=><Pressable key={method} onPress={()=>setExpensePaymentMethod(method)} style={[s.choice,{flex:1},expensePaymentMethod===method&&s.choiceActive]}><Text style={s.itemTitle}>{tr(method)}</Text></Pressable>)}</View>{expensePaymentMethod!=='نقداً'&&<View><Text style={s.fieldLabel}>{tr('الحساب البنكي')}</Text>{bankAccounts.map(account=><Pressable key={account.id} onPress={()=>setExpenseBankAccountId(account.id)} style={[s.choice,expenseBankAccountId===account.id&&s.choiceActive]}><Text style={s.itemTitle}>{account.name} • {(calculateBankBalance(account,bankTransfers,payments,supplierPayments,bankOutflows)/100).toFixed(2)} DH</Text></Pressable>)}{bankAccounts.length===0&&<Text style={s.note}>{tr('أضف حساباً بنكياً من شاشة الصندوق أولاً.')}</Text>}</View>}
          </>}
          <Pressable testID="expense-save" style={s.action} onPress={addExpense}>
            <Text style={s.actionText}>{tr(expenseFrequency?'حفظ المصروف المتكرر':'+ تسجيل المصروف')}</Text>
          </Pressable>
        </View>
        {expenseSchedules.length>0&&<View style={s.panel}>
          <Text style={s.panelTitle}>{tr('المصاريف المتكررة')}</Text>
          {expenseSchedules.map(item=><View key={item.id} style={s.choice}>
            <Text style={s.itemTitle}>{item.title} · {(item.amountCentimes/100).toFixed(2)} DH</Text>
            <Text style={s.itemSub}>{item.category} · {tr(item.frequency==='weekly'?'أسبوعي':'شهري')} · {item.nextDue}</Text>
            {item.nextDue<=todayForExpenses&&<Pressable testID="expense-record-due" style={s.action} onPress={()=>Alert.alert(
              tr('تسجيل الأداء النقدي'),item.title+' · '+(item.amountCentimes/100).toFixed(2)+' DH',[
                {text:tr('إلغاء'),style:'cancel'},
                {text:tr('تأكيد'),onPress:()=>recordScheduledExpense(item.id,item.nextDue)},
              ])}><Text style={s.actionText}>{tr('تسجيل الأداء النقدي')}</Text></Pressable>}
            <Pressable onPress={()=>Alert.alert(tr('حذف المصروف المتكرر؟'),item.title,[
              {text:tr('إلغاء'),style:'cancel'},
              {text:tr('حذف'),style:'destructive',onPress:()=>setExpenseSchedules(current=>current.filter(row=>row.id!==item.id))},
            ])}><Text style={s.delete}>{tr('حذف')}</Text></Pressable>
          </View>)}
        </View>}
        <Text style={s.section}>{tr('سجل المصاريف')} — {visibleExpenses.reduce((sum,item)=>sum+item.amount,0).toFixed(2)} DH</Text>
        {!!expenseCategories.length&&<ScrollView horizontal keyboardShouldPersistTaps="handled">
          {['',...expenseCategories].map(category=><Pressable key={category} onPress={()=>setExpenseCategoryFilter(category)}
            style={[s.choice,{marginEnd:8},category===expenseCategoryFilter&&s.choiceActive]}>
            <Text style={s.itemTitle}>{category||tr('جميع الأصناف')}</Text></Pressable>)}
        </ScrollView>}
        {visibleExpenses.map(item=><View key={item.id} style={s.listItem}>
          <View style={{flex:1}}><Text style={s.itemTitle}>{item.title}</Text>
            <Text style={s.itemSub}>{[
              item.projectId?tr('مشروع')+': '+(projects.find(project=>project.id===item.projectId)?.name||'—'):'',
              item.category,item.date,
            ].filter(Boolean).join(' · ')}</Text></View>
          <Text style={s.itemPrice}>{item.amount.toFixed(2)} DH</Text>
          <Pressable onPress={()=>exportPdf(tr('وصل المصروف'),'',[`${item.title} — ${item.amount.toFixed(2)} DH`,...(item.category?[item.category]:[])],item.amount)}>
            <Text style={s.gold}>PDF</Text></Pressable>
          <Pressable onPress={()=>Alert.alert(tr('حذف المصروف؟'),item.title,[
            {text:tr('إلغاء'),style:'cancel'},
            {text:tr('حذف'),style:'destructive',onPress:()=>{setExpenseCategoryFilter('');setExpenses(current=>current.filter(row=>row.id!==item.id));}},
          ])}><Text style={s.delete}>{tr('حذف')}</Text></Pressable>
        </View>)}
      </>
       :screen==='المشاريع'?<ProjectsWorkspace language={language} projects={projects} expenses={expenses} onCreate={addProject} onStatusChange={changeProjectStatus} onAddTask={addTaskToProject} onToggleTask={toggleProjectTask} onAddExpense={addProjectExpense}/>
       :screen==='الإشعارات الدائنة'?<SalesReturnWorkspace language={language} sales={sales} returns={salesReturns} onCreate={addSalesReturn} onPdf={exportSalesReturnPdf} onRefund={requestCustomerRefund}/>
       :screen==='عروض الأسعار'||screen==='فاتورة مباشرة'?<QuoteWorkspace language={language} products={products} customers={customers} customerCredits={Object.fromEntries(customerBalances.map(balance=>[balance.customerName,balance.customerCreditCentimes]))} quotes={quotes} initialMode={screen==='فاتورة مباشرة'?'invoice':'quote'} showHistory={screen==='عروض الأسعار'} onSave={(quote)=>setQuotes(v=>[quote,...v])} onPdf={exportPdf} onConvert={convertQuote}/>
       :screen==='طلبات الزبناء'&&creatingOrder?<><Pressable style={s.choice} onPress={()=>go('طلبات الزبناء')}>
         <Text style={s.gold}>{tr('إلغاء')}</Text>
       </Pressable><QuoteWorkspace
         language={language} products={products} customers={customers} quotes={[]}
         initialMode="order" showHistory={false}
         onSave={()=>{}} onPdf={exportPdf} onConvert={convertQuote}
         onOrderSaved={()=>go('طلبات الزبناء')}
       /></>
       :screen==='الفواتير'||screen==='Bon de sortie'||screen==='فاتورة أولية'||screen==='طلبات الزبناء'?<>
         <Text style={s.section}>{tr(documentTitle)}</Text>
         {screen==='طلبات الزبناء'&&<Pressable testID="new-customer-order" style={s.action} onPress={()=>setCreatingOrder(true)}>
           <Text style={s.actionText}>{tr('طلب زبون جديد')}</Text>
         </Pressable>}
         {screenDocuments.map(d=><View key={d.id} style={s.listItem}>
           <View style={{flex:1}}><Text style={s.itemTitle}>{d.number} • {d.customerName}</Text><Text style={s.itemSub}>{d.date} • {tr(d.status)} • {d.lines.length} {tr('سطر')}</Text>{d.type==='proforma'&&d.validUntil&&<Text style={s.itemSub}>{tr('صالحة إلى غاية:')} {d.validUntil}</Text>}{d.type==='invoice'&&<><Text style={s.itemSub}>{tr('المدفوع:')} {((d.paidCentimes||0)/100).toFixed(2)} DH • {tr('باقي')} {((Math.max(0,Math.round(d.total*100)-(d.paidCentimes||0)-(d.creditedCentimes||0)))/100).toFixed(2)} DH</Text>{dueDateForInvoice(d)&&<Text style={s.itemSub}>{tr('تاريخ الاستحقاق')}: {dueDateForInvoice(d)}</Text>}</>}</View>
          <Text style={s.itemPrice}>{d.total.toFixed(2)} DH</Text>
           <Pressable onPress={()=>exportPdf(d.type==='invoice'?'Facture':d.type==='proforma'?tr('فاتورة أولية'):d.type==='order'?tr('طلب زبون'):'Bon de sortie',d.customerName,[...d.lines.map(line=>line.productName+' × '+line.qty+' — '+line.total.toFixed(2)+' DH'),...(d.notes?[d.notes]:[]),...(d.type==='invoice'?[tr('المدفوع:')+' '+((d.paidCentimes||0)/100).toFixed(2)+' DH',tr('المخصوم من دين الفاتورة:')+' '+((d.creditedCentimes||0)/100).toFixed(2)+' DH',tr('الباقي:')+' '+(Math.max(0,Math.round(d.total*100)-(d.paidCentimes||0)-(d.creditedCentimes||0))/100).toFixed(2)+' DH']:[]),...(d.type==='proforma'&&d.validUntil?[tr('صالحة إلى غاية:')+' '+d.validUntil]:[])],d.total)}><Text style={s.gold}>PDF</Text></Pressable>
          {d.type==='order'&&<View>
            {(['delivery','invoice'] as const).map(type=>{
              const linked=documents.find(document=>document.sourceQuoteId===d.sourceQuoteId&&document.type===type);
              const label=type==='delivery'?'سند خروج':'فاتورة';
              if(linked)return <Text key={type} testID={'order-linked-'+type} style={s.itemSub}>
                {tr(label)} · {linked.number}
              </Text>;
              return <Pressable key={type} testID={'order-create-'+type} style={s.choice} onPress={()=>convertQuote({
                id:d.sourceQuoteId,customerName:d.customerName,productName:d.lines[0]?.productName||'',
                qty:d.lines[0]?.qty||0,unitPrice:d.lines[0]?.unitPrice||0,total:d.total,
                notes:d.notes,lines:d.lines,
              },type)}><Text style={s.gold}>{tr(label)}</Text></Pressable>;
            })}
          </View>}
        </View>)}
         {screenDocuments.length===0&&<Text style={s.empty}>{tr('مازال ما تسجلات حتى وثيقة من هاد النوع.')}</Text>}
        {sales.length>0&&<Text style={s.note}>{tr('سجل المبيعات القديم باقي محفوظ كما هو.')}</Text>}
      </>
      :screen==='الأداءات'?<><View style={s.panel}><Text style={s.panelTitle}>{tr('تسجيل أداء زبون')}</Text>{customers.map(c=><Pressable key={c.id} onPress={()=>{setPaymentCustomer(String(c.id));setPaymentDocument('');}} style={[s.choice,paymentCustomer===String(c.id)&&s.choiceActive]}><Text style={s.itemTitle}>{c.name}</Text></Pressable>)}
        <Text style={s.fieldLabel}>{tr('اختار الفاتورة (اختياري)')}</Text>
        <Text style={s.panelText}>{tr('إلا ما اخترتيش فاتورة، الأداء كيتوزع على أقدم الفواتير المفتوحة ديال الزبون.')}</Text>
        {documents.filter(d=>d.type==='invoice'&&(!paymentCustomer||d.customerName===customers.find(c=>String(c.id)===paymentCustomer)?.name)&&Math.round(d.total*100)>(d.paidCentimes||0)+(d.creditedCentimes||0)).map(d=><Pressable key={d.id} onPress={()=>setPaymentDocument(String(d.id))} style={[s.choice,paymentDocument===String(d.id)&&s.choiceActive]}><Text style={s.itemTitle}>{d.number} — {tr('باقي')} {((d.total*100-(d.paidCentimes||0)-(d.creditedCentimes||0))/100).toFixed(2)} DH</Text></Pressable>)}
        {selectedPaymentInvoice&&selectedCustomerCreditCentimes>0&&<View style={[s.summary,{marginVertical:8}]}><Text style={s.summaryText}>{tr('رصيد متاح للاستعمال:')} {(selectedCustomerCreditCentimes/100).toFixed(2)} DH</Text><Pressable style={[s.action,{marginTop:8}]} onPress={applyCustomerCreditToSelectedInvoice}><Text style={s.actionText}>{tr('استعمال الرصيد على الفاتورة')}</Text></Pressable></View>}
        <TextInput testID="payment-amount" value={paymentAmount} onChangeText={setPaymentAmount} keyboardType="decimal-pad" placeholder={tr("المبلغ DH")} placeholderTextColor="#888" style={s.input}/><View style={s.row}>{['نقداً','تحويل','شيك'].map(m=><Pressable key={m} onPress={()=>setPaymentMethod(m)} style={[s.choice,{flex:1},paymentMethod===m&&s.choiceActive]}><Text style={s.itemTitle}>{tr(m)}</Text></Pressable>)}</View>{paymentMethod==='شيك'&&<TextInput value={paymentChequeReference} onChangeText={setPaymentChequeReference} placeholder={tr('مرجع الشيك')} placeholderTextColor="#888" style={s.input}/>} {paymentMethod==='تحويل'&&<View><Text style={s.fieldLabel}>{tr('الحساب البنكي')}</Text>{bankAccounts.map(account=><Pressable key={account.id} onPress={()=>setPaymentBankAccountId(account.id)} style={[s.choice,paymentBankAccountId===account.id&&s.choiceActive]}><Text style={s.itemTitle}>{account.name} • {(calculateBankBalance(account,bankTransfers,payments,supplierPayments,bankOutflows)/100).toFixed(2)} DH</Text></Pressable>)}</View>}<TextInput value={paymentNote} onChangeText={setPaymentNote} placeholder={tr('ملاحظات (اختياري)')} placeholderTextColor="#888" style={s.input}/><Pressable style={s.action} testID="payment-save" onPress={addPayment}><Text style={s.actionText}>{tr('تسجيل الأداء')}</Text></Pressable></View><Text style={s.section}>{tr('سجل الأداءات')} ({payments.length})</Text>{payments.map(x=><View key={x.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{x.customerName} • {tr(x.method)}</Text><Text style={s.itemSub}>{x.date} {x.note}{x.reference?' • '+tr('مرجع الشيك')+': '+x.reference:''}{x.allocations?.length?` • ${tr('موزع على الفواتير:')} ${x.allocations.map(allocation=>`${documents.find(document=>document.id===allocation.documentId)?.number||allocation.documentId} ${(allocation.amountCentimes/100).toFixed(2)} DH`).join('، ')}`:''}</Text></View><Text style={s.itemPrice}>{x.amount.toFixed(2)} DH</Text><Pressable onPress={()=>exportPdf('Reçu de paiement',x.customerName,[`Mode: ${x.method}`,`Montant: ${x.amount.toFixed(2)} DH`,...(x.reference?[tr('مرجع الشيك')+': '+x.reference]:[]),x.note],x.amount)}><Text style={s.gold}>PDF</Text></Pressable></View>)}</>
      :screen==='الصندوق'?<><View style={s.panel}><Text style={s.panelTitle}>{tr('الصندوق النقدي')}</Text><Text style={[s.statNum,{marginVertical:8}]}>{tr('الرصيد الحالي:')} {(cashBalanceCentimes/100).toFixed(2)} DH</Text><Text style={s.panelText}>{tr('الرصيد الافتتاحي')}: {(cashAccount.openingBalanceCentimes/100).toFixed(2)} DH{cashAccount.openingDate?' • '+cashAccount.openingDate:''}</Text>{cashAccount.openingDate?<Text style={s.note}>{tr('الرصيد الافتتاحي متسجل. استعمل حركة داخل أو خارج للتصحيح.')}</Text>:<><TextInput value={openingCashAmount} onChangeText={setOpeningCashAmount} keyboardType="decimal-pad" placeholder={tr('الرصيد الافتتاحي')+' DH'} placeholderTextColor="#888" style={s.input}/><Pressable style={s.action} onPress={changeOpeningCash}><Text style={s.actionText}>{tr('تحديد الرصيد الافتتاحي')}</Text></Pressable></>}<Pressable style={[s.choice,{marginTop:8,borderColor:GOLD,alignItems:'center'}]} onPress={exportCashRegisterCsv}><Text style={s.gold}>{tr('تصدير سجل الصندوق CSV')}</Text></Pressable><Pressable style={[s.choice,{marginTop:8,borderColor:GOLD,alignItems:'center'}]} onPress={()=>exportPdf(language==='FR'?'Rapport de caisse':'تقرير الصندوق','',[`${tr('الرصيد الحالي:')} ${(cashBalanceCentimes/100).toFixed(2)} DH`,...cashRegisterRows.map(row=>`${row.date} • ${row.description} • ${row.direction==='in'?'+':'−'}${(row.amountCentimes/100).toFixed(2)} DH`)],cashBalanceCentimes/100)}><Text style={s.gold}>{tr('تصدير تقرير الصندوق PDF')}</Text></Pressable></View><View style={[s.panel,{marginTop:12}]}><Text style={s.panelTitle}>{tr('تسجيل الحركة')}</Text><Text style={s.fieldLabel}>{tr('نوع الحركة')}</Text><View style={s.row}>{(['in','out'] as const).map(direction=><Pressable key={direction} onPress={()=>setCashEntryDirection(direction)} style={[s.choice,{flex:1},cashEntryDirection===direction&&s.choiceActive]}><Text style={s.itemTitle}>{tr(direction==='in'?'داخل للصندوق':'خارج من الصندوق')}</Text></Pressable>)}</View><TextInput value={cashEntryAmount} onChangeText={setCashEntryAmount} keyboardType="decimal-pad" placeholder={tr('المبلغ DH')} placeholderTextColor="#888" style={s.input}/><TextInput value={cashEntryDescription} onChangeText={setCashEntryDescription} placeholder={tr('وصف الحركة')} placeholderTextColor="#888" style={s.input}/><Pressable style={s.action} onPress={addManualCashMovement}><Text style={s.actionText}>{tr('تسجيل الحركة')}</Text></Pressable></View><View style={[s.panel,{marginTop:12}]}><Text style={s.panelTitle}>{tr('الحسابات البنكية والتحويلات')}</Text><TextInput value={bankName} onChangeText={setBankName} placeholder={tr('اسم الحساب البنكي')} placeholderTextColor="#888" style={s.input}/>{!editingBankAccountId&&<TextInput value={bankOpeningAmount} onChangeText={setBankOpeningAmount} keyboardType="decimal-pad" placeholder={tr('الرصيد الافتتاحي البنكي DH')} placeholderTextColor="#888" style={s.input}/>}<Pressable style={s.action} onPress={addBankAccount}><Text style={s.actionText}>{tr(editingBankAccountId?'حفظ اسم الحساب':'إضافة حساب بنكي')}</Text></Pressable>{editingBankAccountId&&<Pressable style={s.choice} onPress={()=>{setEditingBankAccountId(null);setBankName('');}}><Text style={s.itemSub}>{tr('إلغاء التعديل')}</Text></Pressable>}{bankAccounts.map(account=><View key={account.id} style={[s.choice,bankTransferAccountId===account.id&&s.choiceActive]}><Pressable onPress={()=>{setBankTransferAccountId(account.id);setBankStatementClosingBalance('');}}><Text style={s.itemTitle}>{account.name} • {(calculateBankBalance(account,bankTransfers,payments,supplierPayments,bankOutflows)/100).toFixed(2)} DH</Text><Text style={s.itemSub}>{tr('الرصيد الافتتاحي')}: {(account.openingBalanceCentimes/100).toFixed(2)} DH • {account.openingDate}</Text></Pressable><View style={[s.row,{marginTop:6}]}><Pressable style={[s.choice,{flex:1}]} onPress={()=>{setEditingBankAccountId(account.id);setBankName(account.name);setBankTransferAccountId(account.id);}}><Text style={s.gold}>{tr('تعديل الحساب')}</Text></Pressable><Pressable style={[s.choice,{flex:1,borderColor:'#8A3E3E'}]} onPress={()=>removeBankAccount(account)}><Text style={{color:'#E58B83'}}>{tr('حذف الحساب')}</Text></Pressable></View></View>)}<Text style={s.fieldLabel}>{tr('نوع التحويل')}</Text><View style={s.row}>{(['cash_to_bank','bank_to_cash'] as const).map(direction=><Pressable key={direction} onPress={()=>setBankTransferDirection(direction)} style={[s.choice,{flex:1},bankTransferDirection===direction&&s.choiceActive]}><Text style={s.itemTitle}>{tr(direction==='cash_to_bank'?'من الصندوق إلى البنك':'من البنك إلى الصندوق')}</Text></Pressable>)}</View><TextInput value={bankTransferAmount} onChangeText={setBankTransferAmount} keyboardType="decimal-pad" placeholder={tr('مبلغ التحويل DH')} placeholderTextColor="#888" style={s.input}/><TextInput value={bankTransferDescription} onChangeText={setBankTransferDescription} placeholder={tr('وصف التحويل')} placeholderTextColor="#888" style={s.input}/><Pressable style={s.action} disabled={!bankAccounts.length} onPress={addBankTransfer}><Text style={s.actionText}>{tr('تسجيل التحويل')}</Text></Pressable>{bankTransfers.map(item=><Text key={item.id} style={s.itemSub}>{item.date} • {tr(item.direction==='cash_to_bank'?'إيداع بنكي':'سحب من البنك')} • {(item.amountCentimes/100).toFixed(2)} DH • {bankAccounts.find(account=>account.id===item.bankAccountId)?.name||item.bankAccountId}</Text>)}<Text style={s.fieldLabel}>{tr('الحركات البنكية المرتبطة')}</Text>{payments.filter(item=>item.bankAccountId===bankTransferAccountId).map(item=><Text key={'bank-customer-'+item.id} style={s.itemSub}>{item.date} • {tr('قبض بنكي')} • +{item.amount.toFixed(2)} DH • {item.customerName}</Text>)}{supplierPayments.filter(item=>item.bankAccountId===bankTransferAccountId).map(item=><Text key={'bank-supplier-'+item.id} style={s.itemSub}>{item.date} • {tr('دفع بنكي')} • −{item.amount.toFixed(2)} DH • {item.supplierName}</Text>)}{purchases.filter(item=>item.bankAccountId===bankTransferAccountId&&(item.paidAmount||0)>0).map(item=><Text key={'bank-purchase-'+item.id} style={s.itemSub}>{item.date} • {tr('شراء بنكي')} • −{(item.paidAmount||0).toFixed(2)} DH • {item.supplierName}</Text>)}{expenses.filter(item=>item.bankAccountId===bankTransferAccountId).map(item=><Text key={'bank-expense-'+item.id} style={s.itemSub}>{item.date} • {tr('مصروف بنكي')} • −{item.amount.toFixed(2)} DH • {item.title}</Text>)}</View><Text style={s.section}>{tr('سجل حركة الصندوق')} ({cashRegisterRows.length})</Text>{cashRegisterRows.map(row=><View key={row.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{row.description}</Text><Text style={s.itemSub}>{row.date} • {tr(row.direction==='in'?'داخل للصندوق':'خارج من الصندوق')}</Text></View><Text style={[s.itemPrice,{color:row.direction==='in'?'#80C98C':'#E58B83'}]}>{row.direction==='in'?'+':'−'}{(row.amountCentimes/100).toFixed(2)} DH</Text></View>)}{cashRegisterRows.length===0&&<Text style={s.empty}>{tr('مازال ما كايناش حركات.')}</Text>}<View style={[s.panel,{marginTop:12}]}><Text style={s.panelTitle}>{tr('مطابقة كشف البنك')}</Text><Text style={s.panelText}>{tr('اختار حساباً بنكياً من الأعلى، ثم حمّل ملف CSV صادر من البنك.')}</Text><Pressable style={[s.action,{marginTop:8}]} disabled={bankStatementBusy||!bankTransferAccountId} onPress={importBankStatement}><Text style={s.actionText}>{bankStatementBusy?tr('جاري التحميل...'):tr('استيراد كشف البنك CSV')}</Text></Pressable><Text style={s.fieldLabel}>{tr('رصيد الكشف الختامي:')}</Text><TextInput value={bankStatementClosingBalance} onChangeText={setBankStatementClosingBalance} keyboardType="decimal-pad" placeholder="0.00 DH" placeholderTextColor="#888" style={s.input}/>{selectedReconciliation&&<View style={s.summary}><Text style={s.summaryText}>{tr('الرصيد المحسوب حتى تاريخ الكشف:')} {(selectedReconciliation.expectedBalanceCentimes/100).toFixed(2)} DH</Text><Text style={s.summaryText}>{tr('فرق الرصيد:')} {displayedBankClosingCentimes===undefined?'—':((displayedBankClosingCentimes-selectedReconciliation.expectedBalanceCentimes)/100).toFixed(2)} DH</Text><Text style={s.summaryText}>{tr('مطابق')}: {selectedReconciliation.matched} • {tr('غير مطابق')}: {selectedReconciliation.unmatched} • {tr('مطابقة محتملة متعددة')}: {selectedReconciliation.ambiguous}</Text></View>}{selectedStatementLines.map(line=>{const match=selectedStatementMatches.find(item=>item.lineId===line.id);const confirmed=confirmedBankStatementLineIds.includes(line.id);return <View key={line.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{line.description||tr('بدون وصف')}</Text><Text style={s.itemSub}>{line.date} • {(line.amountCentimes/100).toFixed(2)} DH • {tr(match?.status==='matched'?'مطابق':match?.status==='ambiguous'?'مطابقة محتملة متعددة':'غير مطابق')}</Text></View>{match?.status==='matched'&&<Pressable style={s.choice} onPress={()=>toggleBankStatementConfirmation(line.id)}><Text style={s.gold}>{tr(confirmed?'مطابقة معتمدة':'اعتماد المطابقة')}</Text></Pressable>}</View>;})}{selectedStatementLines.length===0&&<Text style={s.empty}>{tr('مازال ما كايناش حركات.')}</Text>}<Pressable style={[s.action,{marginTop:8}]} disabled={!selectedStatementLines.length} onPress={saveBankReconciliation}><Text style={s.actionText}>{tr('حفظ نتيجة التسوية')}</Text></Pressable><Text style={s.section}>{tr('سجل التسويات البنكية')}</Text>{selectedStatementHistory.map(record=><View key={record.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{record.fromDate} — {record.toDate}</Text><Text style={s.itemSub}>{new Date(record.createdAt).toLocaleString(language==='FR'?'fr-MA':'ar-MA')} • {record.confirmed} {tr('مطابق مؤكد')}</Text></View><Text style={s.itemPrice}>{tr('الفرق:')} {(record.differenceCentimes/100).toFixed(2)} DH</Text></View>)}{selectedStatementHistory.length===0&&<Text style={s.empty}>{tr('مازال ما كايناش حركات.')}</Text>}</View></>
      :screen==='النسخ الاحتياطي'?<><View style={s.panel}><Text style={s.panelTitle}>{tr('حماية بياناتك')}</Text><Text style={s.panelText}>{tr('صدر نسخة JSON فيها المنتجات والزبناء والموردين والمبيعات والمرتجعات والمشتريات وأداءات الموردين والمصاريف والصندوق والحسابات البنكية والتحويلات والمشاريع والمهام والعروض والأداءات. خزن الملف فمكان آمن.')}</Text><Pressable style={[s.action,{marginTop:14}]} disabled={backupBusy} onPress={exportBackup}><Text style={s.actionText}>{backupBusy?tr('جاري التحضير...'):tr('تصدير نسخة احتياطية')}</Text></Pressable></View><View style={[s.panel,{marginTop:14}]}><Text style={s.panelTitle}>{tr('استرجاع نسخة')}</Text><Text style={s.panelText}>{tr('اختار ملف النسخة الاحتياطية JSON من الهاتف؛ ويمكنك أيضاً لصق محتواه هنا. الاسترجاع كيعوض البيانات الحالية.')}</Text><Pressable style={[s.choice,{borderColor:GOLD,alignItems:'center'}]} onPress={chooseBackupFile}><Text style={s.gold}>{tr('اختيار ملف النسخة الاحتياطية')}</Text></Pressable><TextInput value={backupText} onChangeText={setBackupText} multiline numberOfLines={8} textAlignVertical="top" placeholder={tr('لصق محتوى ملف JSON هنا...')} placeholderTextColor="#888" style={[s.input,{minHeight:150,textAlign:'left'}]}/><Pressable style={s.action} disabled={backupBusy||!backupText.trim()} onPress={importBackup}><Text style={s.actionText}>{tr('استرجاع البيانات')}</Text></Pressable></View></>
      :screen==='التقارير'?<>
        <View style={s.panel}>
          <Text style={s.panelTitle}>{tr('تقرير النشاط التجاري')}</Text>
          <View style={[s.row,{marginTop:8}]}><TextInput value={reportStart} onChangeText={setReportStart} placeholder={tr('من تاريخ YYYY-MM-DD')} placeholderTextColor="#888" style={[s.input,s.half]}/><TextInput value={reportEnd} onChangeText={setReportEnd} placeholder={tr('إلى تاريخ YYYY-MM-DD')} placeholderTextColor="#888" style={[s.input,s.half]}/></View>
          <View style={s.row}><Pressable style={[s.choice,{flex:1,borderColor:GOLD}]} onPress={applyReportRange}><Text style={s.gold}>{tr('تطبيق الفترة')}</Text></Pressable><Pressable style={[s.choice,{flex:1}]} onPress={()=>{setReportStart('');setReportEnd('');setAppliedReportRange(null);}}><Text style={s.itemTitle}>{tr('مسح الفترة')}</Text></Pressable></View>
          <Text style={s.note}>{appliedReportRange?tr('الفترة المحددة')+': '+(appliedReportRange.from||'—')+' → '+(appliedReportRange.to||'—'):tr('كل الفترات')}</Text>
          <Text style={s.panelText}>{tr('إجمالي المبيعات:')} {reportSalesTotal.toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('إجمالي المشتريات:')} {reportPurchaseTotal.toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('إجمالي المصاريف:')} {reportExpenseTotal.toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('الرصيد الحالي:')} {(cashBalanceCentimes/100).toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('تكلفة البضاعة المباعة (حسب تكلفة البيع المحفوظة):')} {reportProfitLoss.costOfGoodsSold.toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('هامش الربح من المبيعات ذات التكلفة المسجلة:')} {reportProfitLoss.grossProfitOnCostedSales.toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('النتيجة بعد المصاريف على البيانات المحتسبة:')} {reportProfitLoss.netProfitOnCostedSales.toFixed(2)} DH</Text>
          {reportProfitLoss.uncostedRevenue>0&&<Text style={s.note}>{tr('قيمة المبيعات بلا تكلفة محفوظة:')} {reportProfitLoss.uncostedRevenue.toFixed(2)} DH</Text>}
          <Pressable style={s.action} onPress={()=>exportPdf('Rapport d’activité','',[appliedReportRange?tr('الفترة المحددة')+': '+(appliedReportRange.from||'—')+' → '+(appliedReportRange.to||'—'):tr('كل الفترات'),'Ventes nettes: '+reportSalesTotal.toFixed(2)+' DH','Achats (stock): '+reportPurchaseTotal.toFixed(2)+' DH','Dépenses: '+reportExpenseTotal.toFixed(2)+' DH','Solde de caisse: '+(cashBalanceCentimes/100).toFixed(2)+' DH','Coût de revient enregistré: '+reportProfitLoss.costOfGoodsSold.toFixed(2)+' DH','Marge brute calculable: '+reportProfitLoss.grossProfitOnCostedSales.toFixed(2)+' DH','Résultat après dépenses (données comptabilisées): '+reportProfitLoss.netProfitOnCostedSales.toFixed(2)+' DH','Ventes sans coût enregistré: '+reportProfitLoss.uncostedRevenue.toFixed(2)+' DH'],reportProfitLoss.netProfitOnCostedSales)}><Text style={s.actionText}>{tr('تصدير تقرير النشاط PDF')}</Text></Pressable>
          <Pressable style={[s.choice,{marginTop:8,borderColor:GOLD,alignItems:'center'}]} onPress={exportBusinessLedger}><Text style={s.gold}>{tr('تصدير السجل الكامل CSV')}</Text></Pressable>
        </View>
        <View style={[s.panel,{marginTop:12}]}>
          <Text style={s.panelTitle}>{tr('تقرير ديون الزبناء')}</Text>
          <Text style={s.panelText}>{tr('إجمالي المبالغ المتبقية:')} {receivablesTotal.toFixed(2)} DH</Text><Text style={s.panelText}>{tr('أرصدة لصالح الزبناء:')} {(customerBalances.reduce((sum,item)=>sum+item.customerCreditCentimes,0)/100).toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('عدد الفواتير المفتوحة:')} {openInvoiceCount}</Text>
          {customerBalances.filter(x=>x.outstandingCentimes>0||x.customerCreditCentimes>0).map(x=><View key={x.customerName} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{x.customerName}</Text><Text style={s.itemSub}>{x.invoiceCount} {tr('فاتورة')}</Text>{x.customerCreditCentimes>0&&<Text style={s.itemSub}>{tr('رصيد لصالح الزبون:')} {(x.customerCreditCentimes/100).toFixed(2)} DH</Text>}</View><Text style={s.itemPrice}>{(x.outstandingCentimes/100).toFixed(2)} DH</Text></View>)}
          {receivablesTotal===0&&<Text style={s.note}>{tr('ما كايناش ديون مسجلة حالياً.')}</Text>}
          <Pressable style={s.action} onPress={()=>exportPdf('Situation des clients','',customerBalances.filter(x=>x.outstandingCentimes>0).map(x=>x.customerName+' — '+(x.outstandingCentimes/100).toFixed(2)+' DH'),receivablesTotal)}><Text style={s.actionText}>{tr('تصدير تقرير الديون PDF')}</Text></Pressable>
        </View>
        <View style={[s.panel,{marginTop:12}]}>
          <Text style={s.panelTitle}>{tr('تقرير ديون الموردين')}</Text>
          <Text style={s.panelText}>{tr('إجمالي ديون الموردين:')} {supplierOutstandingTotal.toFixed(2)} DH</Text>
          {supplierBalances.filter(item=>item.outstanding>0).map(item=><View key={item.supplierName} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{item.supplierName}</Text><Text style={s.itemSub}>{item.purchaseCount} {tr('مشتريات')}</Text></View><Text style={s.itemPrice}>{item.outstanding.toFixed(2)} DH</Text></View>)}
          {supplierOutstandingTotal===0&&<Text style={s.note}>{tr('ما كايناش ديون للموردين حالياً.')}</Text>}
          <Pressable style={s.action} onPress={()=>exportPdf('Dettes fournisseurs','',supplierBalances.filter(item=>item.outstanding>0).map(item=>item.supplierName+' — '+item.outstanding.toFixed(2)+' DH'),supplierOutstandingTotal)}><Text style={s.actionText}>{tr('تصدير تقرير ديون الموردين PDF')}</Text></Pressable>
        </View>
        <PurchaseReportWorkspace language={language} purchases={purchases} supplierPayments={supplierPayments}
          onPdf={exportPdf} onCsv={exportCsvFile}/>
        <View style={[s.panel,{marginTop:12}]}>
          <Text style={s.panelTitle}>{tr('تقرير المخزون')}</Text>
          <Text style={s.panelText}>{tr('عدد المنتجات:')} {products.length}</Text>
          <Text style={s.panelText}>{tr('قيمة المخزون بسعر البيع:')} {stockValue.toFixed(2)} DH</Text>
          <Text style={s.panelText}>{tr('منتجات نافدة:')} {outOfStockCount}</Text>
          <Text style={s.panelText}>{tr('منتجات قليلة المخزون:')} {lowStockProducts.length}</Text>
          {products.map(p=><View key={p.id} style={s.listItem}><View style={{flex:1}}><Text style={s.itemTitle}>{p.name}</Text><Text style={s.itemSub}>{tr('الكمية:')} {p.qty}</Text></View><Text style={s.itemPrice}>{(p.price*p.qty).toFixed(2)} DH</Text></View>)}
          <Pressable style={s.action} onPress={()=>exportPdf('Etat du stock','',products.map(p=>p.name+' — '+p.qty+' × '+p.price.toFixed(2)+' DH'),stockValue)}><Text style={s.actionText}>{tr('تصدير حالة المخزون PDF')}</Text></Pressable>
        </View>
        <Text style={s.note}>{tr('الربح المحسوب يعتمد على تكلفة الوحدة المسجلة وقت البيع. السجلات القديمة بلا تكلفة تبقى خارج هامش الربح، والنتيجة لا تشمل الضرائب أو الالتزامات غير المسجلة.')}</Text>
      </>
      :<View style={s.panel}><Text style={s.panelTitle}>{tr('قسم ')}{tr(screen)}</Text><Text style={s.panelText}>{tr('الواجهة الأولية موجودة. الوظائف التفصيلية لهذا القسم مازال ما تبرمجاتش.')}</Text><Text style={s.note}>{tr('الحالة: قيد التطوير')}</Text></View>}
      <Text style={s.footer}>HamZa • com.hamza.app • v0.8.0 • {tr('البيانات محفوظة على الهاتف')}</Text>
    </ScrollView>
    {historyContact&&<ContactHistoryWorkspace language={language} contact={historyContact} entries={contactInteractions}
      onAdd={entry=>setContactInteractions(current=>[entry,...current])}
      onComplete={id=>setContactInteractions(current=>current.map(entry=>entry.id===id?{...entry,completedAt:new Date().toISOString()}:entry))}
      onClose={()=>setHistoryContact(null)}/>}
    <Modal visible={!!photoPreview} transparent animationType="fade" onRequestClose={()=>setPhotoPreview(null)}><Pressable onPress={()=>setPhotoPreview(null)} style={{flex:1,backgroundColor:'rgba(0,0,0,0.94)',justifyContent:'center',alignItems:'center',padding:16}}><Image source={{uri:photoPreview||undefined}} resizeMode="contain" style={{width:'100%',height:'85%'}}/><Text style={{color:'#FFF',marginTop:12}}>{tr('اضغط لإغلاق الصورة')}</Text></Pressable></Modal></SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:'#101010',paddingTop:Platform.OS==='android'?(NativeStatusBar.currentHeight??0):0},header:{padding:18,flexDirection:'row',justifyContent:'space-between',alignItems:'center',borderBottomWidth:1,borderColor:'#292929'},brand:{fontSize:29,fontWeight:'900',color:GOLD},sub:{color:'#999',marginTop:2,fontSize:12},lang:{borderWidth:1,borderColor:GOLD,borderRadius:9,padding:9},gold:{color:GOLD,fontWeight:'800'},body:{padding:16,paddingBottom:30},topline:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:14},back:{color:GOLD,fontWeight:'700'},heading:{fontSize:22,fontWeight:'800',color:'#FFF'},hero:{backgroundColor:'#211D14',borderColor:'#5D4A25',borderWidth:1,borderRadius:16,padding:19,marginBottom:14},heroLabel:{color:'#D6C49B'},heroTitle:{fontSize:31,fontWeight:'900',color:GOLD,marginVertical:5},heroText:{color:'#DDD'},stats:{flexDirection:'row',gap:8,marginBottom:10},stat:{flex:1,backgroundColor:'#1C1C1C',borderRadius:11,padding:11,borderWidth:1,borderColor:'#333'},statNum:{color:GOLD,fontWeight:'900',fontSize:16},statLabel:{color:'#AAA',fontSize:11,marginTop:5},summary:{backgroundColor:'#1B1B1B',borderRadius:10,padding:12,marginBottom:14},summaryText:{color:'#DDD',marginVertical:3},search:{backgroundColor:'#1D1D1D',borderRadius:10,padding:13,color:'#FFF',marginBottom:14,borderWidth:1,borderColor:'#333',textAlign:'auto'},grid:{flexDirection:'row',flexWrap:'wrap',gap:9},tile:{width:'48%',minHeight:102,backgroundColor:'#1B1B1B',borderColor:'#383838',borderWidth:1,borderRadius:12,padding:12,justifyContent:'center'},tileIcon:{fontSize:19,color:GOLD,marginBottom:5},tileTitle:{color:'#FFF',fontSize:15,fontWeight:'800'},tileSub:{color:GOLD,fontSize:11,marginTop:4},panel:{backgroundColor:'#1B1B1B',padding:16,borderRadius:14,borderWidth:1,borderColor:'#444'},panelTitle:{color:GOLD,fontSize:19,fontWeight:'800',marginBottom:12},input:{backgroundColor:'#111',borderColor:'#3A3A3A',borderWidth:1,borderRadius:9,padding:12,color:'#FFF',marginBottom:10,textAlign:'auto',flex:1},row:{flexDirection:'row',gap:8},half:{minWidth:0},action:{marginTop:3,backgroundColor:GOLD,borderRadius:9,padding:13,alignItems:'center'},actionText:{color:'#151515',fontWeight:'900'},section:{color:'#FFF',fontWeight:'800',fontSize:17,marginTop:20,marginBottom:10},empty:{color:'#888',textAlign:'center',padding:12},listItem:{backgroundColor:'#1B1B1B',borderRadius:10,padding:13,marginBottom:8,flexDirection:'row',alignItems:'center',gap:10,borderWidth:1,borderColor:'#333'},itemTitle:{color:'#FFF',fontWeight:'800'},itemSub:{color:'#999',fontSize:12,marginTop:4},itemPrice:{color:GOLD,fontWeight:'800'},delete:{color:'#E28A78',fontSize:12,fontWeight:'700'},panelText:{color:'#DDD',lineHeight:24},note:{color:GOLD,marginTop:14},fieldLabel:{color:'#CCC',marginTop:10,marginBottom:7,fontWeight:'700'},choice:{borderWidth:1,borderColor:'#393939',borderRadius:8,padding:10,marginBottom:6},choiceActive:{borderColor:GOLD,backgroundColor:'#302819'},footer:{textAlign:'center',color:'#666',marginTop:28,fontSize:11}});


const dashboard = StyleSheet.create({
  background: {backgroundColor:'#f5f5f7'},
  header: {backgroundColor:'#f7f7f9', borderColor:'#e4e2e8'},
  brand: {color:'#201c26'},
  heading: {color:'#201c26', fontWeight:'600'},
  caption: {color:'#625d6b', fontSize:14},
  accent: {color:'#6b29b3', fontWeight:'700'},
  language: {borderColor:'#6b29b3'},
  toolbar: {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:10, marginBottom:18},
  control: {padding:10, minHeight:44, justifyContent:'center', backgroundColor:'#fff', borderWidth:1, borderColor:'#e4e2e8', borderRadius:8},
  section: {color:'#201c26', fontSize:18, fontWeight:'700', marginTop:12, marginBottom:10},
  cards: {flexDirection:'row', flexWrap:'wrap', gap:10},
  card: {flexBasis:'46%', flexGrow:1, minHeight:72, gap:5, backgroundColor:'#fff', borderWidth:1, borderColor:'#e9e7ee', borderRadius:12, padding:13},
  fullCard: {flexBasis:'auto', flexGrow:0, marginTop:10},
  amount: {color:'#201c26', fontSize:21, fontWeight:'700'},
  search: {minHeight:44, marginVertical:12, paddingHorizontal:12, backgroundColor:'#fff', color:'#201c26', borderWidth:1, borderColor:'#e4e2e8', borderRadius:8},
});
