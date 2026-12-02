import {isValidIsoDate} from './domain/document-conversion';
import {StockMovement,warehouseStock} from './inventory';
import {recordSupplierReturnCredit,type SupplierAccountPurchase,type SupplierAccountPayment} from './supplier-account';

export type PurchaseKind = "request" | "order" | "receipt" | "supplier_invoice" | "supplier_credit";
export type PurchaseStatus = "draft" | "confirmed" | "received" | "cancelled";
export type PurchaseLine = { productId: string; description: string; quantity: number; unitCost: number; discount: number };
export type SupplierReceiptInvoice={number:string;date:string};
export type PurchaseDocument = {
  id: string; number: string; kind: PurchaseKind; status: PurchaseStatus;
  supplierId: string; warehouseId?: string; sourceDocumentId?: string;
  lines: PurchaseLine[]; globalDiscount: number; createdAt: string; dueDate?: string; physicalReturn?: boolean; supplierInvoice?:SupplierReceiptInvoice;
};
export type SupplierPayment = { id: string; supplierId: string; amount: number; date: string; method: "cash" | "bank" | "cheque"; reference?: string };

export function createPurchaseDocument(input:{id:string;number:string;kind:PurchaseKind;supplierId:string;warehouseId?:string;sourceDocumentId?:string;physicalReturn?:boolean;lines:PurchaseLine[];globalDiscount?:number;createdAt:string},existing:readonly PurchaseDocument[]=[]):PurchaseDocument{
  const doc:PurchaseDocument={...input,status:'draft',globalDiscount:input.globalDiscount??0,lines:input.lines.map(line=>({...line}))};
  if(!doc.id.trim()||existing.some(item=>item.id===doc.id))throw new Error('معرف وثيقة الشراء فارغ أو مستعمل.');
  if(!doc.number.trim()||existing.some(item=>item.number===doc.number))throw new Error('رقم وثيقة الشراء فارغ أو مستعمل.');
  const errors=validatePurchase(doc);
  if(errors.length)throw new Error(errors[0]);
  if(!Number.isFinite(doc.globalDiscount)||doc.globalDiscount<0||doc.globalDiscount>purchaseTotals(doc).subtotal)throw new Error('التخفيض العام غير صالح.');
  if(doc.physicalReturn&&(doc.kind!=='supplier_credit'||!doc.warehouseId||!doc.sourceDocumentId))throw new Error('خاص اختيار المخزن وتاريخ الإرجاع.');
  if(!doc.createdAt.trim())throw new Error('تاريخ وثيقة الشراء إجباري.');
  return doc;
}

export function normalizePurchaseDocuments(value:unknown):PurchaseDocument[]{
  if(!Array.isArray(value))return [];
  const ids=new Set<string>(),numbers=new Set<string>();
  return value.flatMap(raw=>{
    if(typeof raw!=='object'||raw===null)return [];
    const doc=raw as Partial<PurchaseDocument>;
    if(typeof doc.id!=='string'||!doc.id.trim()||ids.has(doc.id)||typeof doc.number!=='string'||!doc.number.trim()||numbers.has(doc.number)||!['request','order','receipt','supplier_invoice','supplier_credit'].includes(doc.kind||'')||!['draft','confirmed','received','cancelled'].includes(doc.status||'')||typeof doc.supplierId!=='string'||!Array.isArray(doc.lines)||typeof doc.createdAt!=='string')return [];
    const candidate=doc as PurchaseDocument;
    if(validatePurchase(candidate).length||!Number.isFinite(candidate.globalDiscount)||candidate.globalDiscount<0||candidate.globalDiscount>purchaseTotals(candidate).subtotal)return [];
    if(candidate.status==='received'&&candidate.kind!=='receipt')return [];
    if(candidate.status==='received'&&!candidate.warehouseId)return [];
    if(candidate.physicalReturn!==undefined&&(candidate.kind!=='supplier_credit'||typeof candidate.physicalReturn!=='boolean'||candidate.physicalReturn&&(!candidate.warehouseId||!candidate.sourceDocumentId?.trim())))return [];
    ids.add(candidate.id);numbers.add(candidate.number);
    const {supplierInvoice,...rest}=candidate;
    const invoice=candidate.kind==='receipt'&&candidate.status==='received'?parseSupplierReceiptInvoice(supplierInvoice):undefined;
    return [{...rest,lines:candidate.lines.map(line=>({...line})),...(invoice?{supplierInvoice:invoice}:{})}];
  });
}

function parseSupplierReceiptInvoice(value:unknown):SupplierReceiptInvoice|undefined {
  if(!value||typeof value!=='object')return undefined;
  const {number,date}=value as Partial<SupplierReceiptInvoice>;
  if(typeof number!=='string'||typeof date!=='string')return undefined;
  const clean=number.trim(),issued=date.trim();
  return clean&&clean.length<=100&&isValidIsoDate(issued)?{number:clean,date:issued}:undefined;
}

/** Document metadata only: receiving is the one action responsible for posting inventory and debt. */
export function saveSupplierReceiptInvoice(documents:readonly PurchaseDocument[],receiptId:string,input:SupplierReceiptInvoice):PurchaseDocument[]{
  const receipt=documents.find(doc=>doc.id===receiptId&&doc.kind==='receipt'&&doc.status==='received');
  if(!receipt)throw new Error('خاص سند استلام مؤكد.');
  const invoice=parseSupplierReceiptInvoice(input);
  if(!invoice)throw new Error('دخل رقم الفاتورة وتاريخ صحيح.');
  const key=(number:string)=>number.normalize('NFKC').toLowerCase().trim();
  if(documents.some(doc=>doc.id!==receiptId&&doc.kind==='receipt'&&doc.status==='received'&&doc.supplierId===receipt.supplierId&&doc.supplierInvoice&&key(doc.supplierInvoice.number)===key(invoice.number)))throw new Error('رقم الفاتورة مسجل عند هاد المورد.');
  return documents.map(doc=>doc.id===receiptId?{...doc,supplierInvoice:invoice}:doc);
}

export function canCreateFullReceipt(orderId:string,documents:readonly PurchaseDocument[]):boolean {
  return !documents.some(doc=>doc.kind==='receipt'&&doc.sourceDocumentId===orderId&&doc.status!=='cancelled');
}

export function getReceivablePurchaseDocument(receiptId:string,documents:readonly PurchaseDocument[]):PurchaseDocument {
  const receipt=documents.find(doc=>doc.id===receiptId&&doc.kind==='receipt'&&doc.status==='draft');
  if(!receipt)throw new Error('سند الاستلام غير صالح أو مستلم من قبل.');
  if(receipt.sourceDocumentId&&documents.some(doc=>doc.id!==receiptId&&doc.kind==='receipt'&&doc.status==='received'&&doc.sourceDocumentId===receipt.sourceDocumentId))throw new Error('الأمر عندو سند استلام مسجل من قبل.');
  return receipt;
}

export function purchaseTotals(doc: PurchaseDocument) {
  const subtotal = doc.lines.reduce((sum, line) => sum + Math.max(0, line.quantity * line.unitCost - line.discount), 0);
  const discount = Math.min(subtotal, Math.max(0, doc.globalDiscount));
  return { subtotal, discount, total: Math.max(0, subtotal - discount) };
}

export function validatePurchase(doc: PurchaseDocument): string[] {
  const errors: string[] = [];
  if (!doc.supplierId) errors.push("خاص اختيار المورد");
  if (!doc.lines.length) errors.push("زيد منتوج واحد على الأقل");
  if (doc.kind === "receipt" && !doc.warehouseId) errors.push("خاص اختيار المخزن");
  doc.lines.forEach((line, i) => {
    if (!line.productId) errors.push(`المنتوج رقم ${i + 1} غير محدد`);
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) errors.push(`الكمية غير صحيحة فالسطر ${i + 1}`);
    if (!Number.isFinite(line.unitCost) || line.unitCost < 0) errors.push(`ثمن الشراء غير صحيح فالسطر ${i + 1}`);
    if (line.discount < 0 || line.discount > line.quantity * line.unitCost) errors.push(`التخفيض غير صحيح فالسطر ${i + 1}`);
  });
  return errors;
}

const allowed: Record<PurchaseKind, PurchaseStatus[]> = {
  request: ["draft", "confirmed", "cancelled"],
  order: ["draft", "confirmed", "cancelled"],
  receipt: ["draft", "received", "cancelled"],
  supplier_invoice: ["draft", "confirmed", "cancelled"],
  supplier_credit: ["draft", "confirmed", "cancelled"]
};

export function changePurchaseStatus(doc: PurchaseDocument, next: PurchaseStatus): PurchaseDocument {
  if (!allowed[doc.kind].includes(next)) throw new Error("هاد المرحلة ما مسموحاش لهاد الوثيقة");
  if (doc.status === "cancelled") throw new Error("الوثيقة ملغاة");
  if (doc.status === "received" && next !== "received") throw new Error("الاستلام مسجل نهائيا");
  if (doc.kind === "supplier_credit" && doc.status === "confirmed" && next === "cancelled") throw new Error("ما يمكنش تلغي إشعار دائن تطبق من قبل.");
  return { ...doc, status: next };
}

export function convertPurchaseDocument(source:PurchaseDocument,kind:PurchaseKind,input:{id:string;number:string;createdAt:string;warehouseId?:string},existing:readonly PurchaseDocument[]):PurchaseDocument{
  const allowed=(source.kind==='request'&&kind==='order')||(source.kind==='order'&&kind==='receipt');
  if(!allowed)throw new Error('تحويل وثيقة الشراء للمرحلة المطلوبة غير مسموح.');
  if(source.status!=='confirmed')throw new Error('أكد الوثيقة قبل تحويلها للمرحلة التالية.');
  if(kind==='receipt'&&!input.warehouseId)throw new Error('اختار المخزن قبل إنشاء سند الاستلام.');
  if(kind==='receipt'&&!canCreateFullReceipt(source.id,existing))throw new Error('الأمر عندو سند استلام مسجل من قبل.');
  return createPurchaseDocument({id:input.id,number:input.number,kind,supplierId:source.supplierId,warehouseId:input.warehouseId,sourceDocumentId:source.id,lines:source.lines,globalDiscount:source.globalDiscount,createdAt:input.createdAt},existing);
}

export function prepareSupplierReturn(input:{document:PurchaseDocument;purchase:{id:number;productId?:string;qty:number;unitCost:number};movements:readonly StockMovement[];previouslyReturnedQuantity:number;createdAt:string}):StockMovement{
  const {document,purchase}=input;
  if(document.kind!=='supplier_credit'||document.status!=='draft'||!document.physicalReturn)throw new Error('وثيقة الإرجاع الفعلي غير صالحة.');
  if(document.sourceDocumentId!==String(purchase.id)||!purchase.productId||document.lines.length!==1)throw new Error('الإرجاع خاصو يرتبط بمنتج شراء واحد.');
  if(!Number.isFinite(purchase.qty)||purchase.qty<=0||!Number.isFinite(input.previouslyReturnedQuantity)||input.previouslyReturnedQuantity<0)throw new Error('كمية الشراء المرتجع غير صالحة.');
  const line=document.lines[0];
  if(line.productId!==purchase.productId||line.quantity<=0||!Number.isInteger(line.quantity)||line.unitCost<0||Math.round(line.unitCost*100)!==Math.round(purchase.unitCost*100)||line.discount!==0)throw new Error('بيانات منتج أو كمية الإرجاع غير صالحة.');
  if(input.previouslyReturnedQuantity+line.quantity>purchase.qty)throw new Error('كمية الإرجاع كتفوت الكمية اللي تشرت.');
  if(!document.warehouseId||!input.createdAt.trim())throw new Error('خاص اختيار المخزن وتاريخ الإرجاع.');
  if(line.quantity>warehouseStock([...input.movements],purchase.productId,document.warehouseId))throw new Error('المخزون فهاد المخزن ما كافيش للإرجاع.');
  return {id:`supplier-return-${document.id}`,productId:purchase.productId,warehouseId:document.warehouseId,kind:'return_out',quantity:line.quantity,unitCost:line.unitCost,createdAt:input.createdAt,reference:document.number,note:'إرجاع فعلي للمورد'};
}

/** Derive one validated stock movement and one noncash credit before changing any state. */
export function stageSupplierReturn(input:{
  document:PurchaseDocument; purchase:SupplierAccountPurchase&{productId?:string;qty:number;unitCost:number};
  documents:readonly PurchaseDocument[]; movements:readonly StockMovement[]; payments:readonly SupplierAccountPayment[];
  id:number; date:string; createdAt:string;
}){
  const {document,purchase}=input;
  const reference=String(purchase.id);
  const confirmed=input.documents.filter(item=>item.kind==='supplier_credit'&&item.status==='confirmed'&&item.physicalReturn&&item.sourceDocumentId===reference);
  const previous=purchase.historicalSupplierReturns??[];
  const previouslyReturnedQuantity=previous.reduce((sum,item)=>sum+item.qty,0)+confirmed.reduce((sum,item)=>sum+item.lines.reduce((qty,line)=>qty+line.quantity,0),0);
  if(input.movements.some(item=>item.id==='supplier-return-'+document.id))throw new Error('تسجل هاد الإشعار الدائن من قبل.');
  const movement=prepareSupplierReturn({...input,previouslyReturnedQuantity});
  // Return value is based on the original unit cost, never an edited draft value.
  const amountCentimes=Math.round(movement.quantity*purchase.unitCost*100);
  const previousCentimes=previous.reduce((sum,item)=>sum+item.amountCentimes,0)+confirmed.reduce((sum,item)=>sum+Math.round(purchaseTotals(item).total*100),0);
  const purchaseCentimes=Math.round(purchase.total*100);
  if(document.globalDiscount!==0||Math.round(purchaseTotals(document).total*100)!==amountCentimes||!Number.isSafeInteger(amountCentimes)||!Number.isSafeInteger(previousCentimes)||!Number.isSafeInteger(purchaseCentimes)||previousCentimes+amountCentimes>purchaseCentimes)throw new Error('قيمة الإرجاع كتفوت قيمة الشراء الأصلية أو ما مطابقاش ليها.');
  const credit=recordSupplierReturnCredit({purchase,payments:input.payments,amount:amountCentimes/100,id:input.id,date:input.date,reference:document.number});
  return {movement,credit};
}

export function supplierOutstanding(invoiceTotal: number, payments: SupplierPayment[], supplierId: string): number {
  const paid = payments.filter(p => p.supplierId === supplierId).reduce((sum, p) => sum + Math.max(0, p.amount), 0);
  return Math.max(0, invoiceTotal - paid);
}

export function validateSupplierPayment(payment: SupplierPayment): string[] {
  const errors: string[] = [];
  if (!payment.supplierId) errors.push("المورد إجباري");
  if (!Number.isFinite(payment.amount) || payment.amount <= 0) errors.push("مبلغ الأداء خاصو يكون أكبر من صفر");
  if (!payment.date) errors.push("تاريخ الأداء إجباري");
  if (payment.method === "cheque" && !payment.reference?.trim()) errors.push("مرجع الشيك إجباري");
  return errors;
}
