import {isValidIsoDate} from './domain/document-conversion';
import {StockMovement,warehouseStock} from './inventory';
import {recordSupplierReturnCredit,type SupplierAccountPurchase,type SupplierAccountPayment} from './supplier-account';

export type PurchaseKind = "request" | "order" | "receipt" | "supplier_invoice" | "supplier_credit";
export type PurchaseStatus = "draft" | "confirmed" | "received" | "cancelled";
export type PurchaseLine = { productId: string; description: string; quantity: number; unitCost: number; discount: number; receiptPricing?:ReceiptPricing };
export type SupplierReceiptInvoice={number:string;date:string};
export type PurchaseDocument = {
  id: string; number: string; kind: PurchaseKind; status: PurchaseStatus;
  supplierId: string; warehouseId?: string; sourceDocumentId?: string;
  lines: PurchaseLine[]; globalDiscount: number; createdAt: string; dueDate?: string; physicalReturn?: boolean; supplierInvoice?:SupplierReceiptInvoice; receiptBatch?:true;
};
export type SupplierPayment = { id: string; supplierId: string; amount: number; date: string; method: "cash" | "bank" | "cheque"; reference?: string };

export function createPurchaseDocument(input:{id:string;number:string;kind:PurchaseKind;supplierId:string;warehouseId?:string;sourceDocumentId?:string;physicalReturn?:boolean;receiptBatch?:true;lines:PurchaseLine[];globalDiscount?:number;createdAt:string},existing:readonly PurchaseDocument[]=[]):PurchaseDocument{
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

const receiptConflict='الأمر عندو سند استلام مسجل من قبل.';
const invalidBatch='راجع الكميات المتبقية وبيانات سند الاستلام.';
const quantityScale=1_000_000;

type ReceiptPricing={orderLine:number;grossCentimes:number;globalCentimes:number};
export type ReceiptSelection={orderLine:number;quantity:number};

function quantityUnits(quantity:number){
  const scale=quantity*quantityScale,units=Math.round(scale);
  if(!Number.isSafeInteger(units)||units<=0||Math.abs(scale-units)>0.0001)throw new Error(invalidBatch);
  return units;
}

function portion(total:number,done:number,maximum:number){
  return done===maximum?total:Math.round(total*(done/maximum));
}

function orderPricing(order:PurchaseDocument){
  let rawSubtotal=0,previous=0;
  const lines=order.lines.map(line=>{
    rawSubtotal+=Math.max(0,line.quantity*line.unitCost-line.discount);
    const cumulative=Math.round(rawSubtotal*100),subtotal=cumulative-previous;
    previous=cumulative;
    const gross=Math.max(subtotal,Math.round(line.quantity*line.unitCost*100));
    if(!Number.isSafeInteger(gross)||!Number.isSafeInteger(cumulative))throw new Error(invalidBatch);
    return {units:quantityUnits(line.quantity),gross,subtotal,global:0};
  });
  const discount=previous-Math.round(purchaseTotals(order).total*100);
  let running=0,allocated=0;
  return lines.map(line=>{
    running+=line.subtotal;
    const next=previous?portion(discount,running,previous):0;
    const global=next-allocated;
    allocated=next;
    return {...line,global};
  });
}

type OrderPricingLine=ReturnType<typeof orderPricing>[number];
function cumulativePricing(line:OrderPricingLine,units:number){
  const gross=portion(line.gross,units,line.units);
  const discount=line.gross?portion(line.gross-line.subtotal,gross,line.gross):0;
  const global=line.subtotal?portion(line.global,gross-discount,line.subtotal):0;
  return {gross,discount,global};
}

function receiptHistory(order:PurchaseDocument,documents:readonly PurchaseDocument[],excludeId?:string){
  const history=order.lines.map(()=>({units:0,gross:0,discount:0,global:0}));
  const pricing=orderPricing(order);
  documents.forEach(receipt=>{
    if(receipt.kind!=='receipt'||receipt.sourceDocumentId!==order.id||receipt.status==='cancelled'||receipt.id===excludeId)return;
    // One draft reserves the next batch. Historical full or malformed receipts
    // conservatively block new receiving instead of being treated as zero.
    if(receipt.status!=='received'||receipt.receiptBatch!==true)throw new Error(receiptConflict);
    if(receipt.supplierId!==order.supplierId||!receipt.warehouseId||(order.warehouseId&&receipt.warehouseId!==order.warehouseId))throw new Error(invalidBatch);
    const seen=new Set<number>();
    let global=0;
    receipt.lines.forEach(line=>{
      const detail=line.receiptPricing;
      const dest=detail&&history[detail.orderLine];
      const source=detail&&order.lines[detail.orderLine];
      if(!detail||!dest||!source||seen.has(detail.orderLine)||source.productId!==line.productId||source.unitCost!==line.unitCost||!validReceiptPricing(detail,line.discount))throw new Error(invalidBatch);
      seen.add(detail.orderLine);
      dest.units+=quantityUnits(line.quantity);
      dest.gross+=detail.grossCentimes;
      dest.discount+=Math.round(line.discount*100);
      dest.global+=detail.globalCentimes;
      global+=detail.globalCentimes;
    });
    if(global!==Math.round(receipt.globalDiscount*100))throw new Error(invalidBatch);
  });
  history.forEach((item,index)=>{
    const line=pricing[index],expected=cumulativePricing(line,item.units);
    if(item.units>line.units||item.gross!==expected.gross||item.discount!==expected.discount||item.global!==expected.global)throw new Error(invalidBatch);
  });
  return {pricing,history};
}

function validReceiptPricing(detail:ReceiptPricing,discount:number){
  return Number.isSafeInteger(detail.orderLine)&&detail.orderLine>=0&&Number.isSafeInteger(detail.grossCentimes)&&detail.grossCentimes>=0&&
    Number.isSafeInteger(detail.globalCentimes)&&detail.globalCentimes>=0&&Number.isFinite(discount)&&discount>=0&&
    Math.round(discount*100)+detail.globalCentimes<=detail.grossCentimes;
}

export function remainingPurchaseOrderLines(order:PurchaseDocument,documents:readonly PurchaseDocument[]):number[] {
  if(order.kind!=='order'||order.status!=='confirmed')return [];
  try{
    const {pricing,history}=receiptHistory(order,documents);
    return pricing.map((line,i)=>(line.units-history[i].units)/quantityScale);
  }catch{return [];}
}

type ReceiptIdentity={id:string;number:string;createdAt:string;warehouseId:string};
export function createPartialPurchaseReceipt(orderId:string,selection:readonly ReceiptSelection[],input:ReceiptIdentity,documents:readonly PurchaseDocument[],excludeId?:string):PurchaseDocument {
  const order=documents.find(doc=>doc.id===orderId&&doc.kind==='order'&&doc.status==='confirmed');
  if(!order)throw new Error('أكد الوثيقة قبل تحويلها للمرحلة التالية.');
  if(!input.warehouseId||(order.warehouseId&&input.warehouseId!==order.warehouseId))throw new Error('اختار المخزن قبل إنشاء سند الاستلام.');
  const {pricing,history}=receiptHistory(order,documents,excludeId);
  const seen=new Set<number>();
  let global=0;
  const lines=[...selection].sort((a,b)=>a.orderLine-b.orderLine).map(({orderLine,quantity})=>{
    const units=quantityUnits(quantity),line=pricing[orderLine],before=history[orderLine];
    if(!Number.isInteger(orderLine)||!line||!before||seen.has(orderLine)||units>line.units-before.units)throw new Error(invalidBatch);
    seen.add(orderLine);
    const after=cumulativePricing(line,before.units+units);
    const globalCentimes=after.global-before.global;
    global+=globalCentimes;
    return {...order.lines[orderLine],quantity:units/quantityScale,discount:(after.discount-before.discount)/100,
      receiptPricing:{orderLine,grossCentimes:after.gross-before.gross,globalCentimes}};
  });
  return createPurchaseDocument({...input,kind:'receipt',supplierId:order.supplierId,sourceDocumentId:orderId,lines,globalDiscount:global/100,receiptBatch:true},documents.filter(doc=>doc.id!==excludeId));
}

/** Amounts posted to accounts come from the same centime snapshot shown on the receipt. */
export function purchaseReceiptLineTotals(doc:PurchaseDocument):number[] {
  if(doc.receiptBatch===true&&doc.lines.every(line=>line.receiptPricing&&validReceiptPricing(line.receiptPricing,line.discount))){
    return doc.lines.map(line=>line.receiptPricing!.grossCentimes-Math.round(line.discount*100)-line.receiptPricing!.globalCentimes);
  }
  // Historical receipts use their printed total, allocated by cumulative line
  // subtotal so that rounding can neither understate nor inflate debt.
  const totals=purchaseTotals(doc),target=Math.round(totals.total*100);
  let accumulated=0,posted=0;
  return doc.lines.map((line,index)=>{
    accumulated+=Math.max(0,line.quantity*line.unitCost-line.discount);
    const next=index===doc.lines.length-1?target:totals.subtotal?Math.min(target,Math.round(target*(accumulated/totals.subtotal))):0;
    const share=next-posted;
    posted=next;
    return share;
  });
}

export function getReceivablePurchaseDocument(receiptId:string,documents:readonly PurchaseDocument[]):PurchaseDocument {
  const receipt=documents.find(doc=>doc.id===receiptId&&doc.kind==='receipt'&&doc.status==='draft');
  if(!receipt)throw new Error('سند الاستلام غير صالح أو مستلم من قبل.');
  if(receipt.receiptBatch===true){
    if(!receipt.sourceDocumentId||!receipt.lines.every(line=>line.receiptPricing&&validReceiptPricing(line.receiptPricing,line.discount)))throw new Error(invalidBatch);
    const expected=createPartialPurchaseReceipt(receipt.sourceDocumentId,receipt.lines.map(line=>({orderLine:line.receiptPricing!.orderLine,quantity:line.quantity})),
      {id:receipt.id,number:receipt.number,warehouseId:receipt.warehouseId??'',createdAt:receipt.createdAt},documents,receipt.id);
    if(expected.supplierId!==receipt.supplierId||expected.globalDiscount!==receipt.globalDiscount||expected.lines.some((line,i)=>{
      const actual=receipt.lines[i];
      return line.productId!==actual.productId||line.quantity!==actual.quantity||line.unitCost!==actual.unitCost||line.discount!==actual.discount||
        line.receiptPricing?.orderLine!==actual.receiptPricing?.orderLine||line.receiptPricing?.grossCentimes!==actual.receiptPricing?.grossCentimes||line.receiptPricing?.globalCentimes!==actual.receiptPricing?.globalCentimes;
    }))throw new Error(invalidBatch);
  }else if(receipt.receiptBatch!==undefined||receipt.lines.some(line=>line.receiptPricing!==undefined)){
    throw new Error(invalidBatch);
  }else if(receipt.sourceDocumentId){
    if(documents.some(doc=>doc.id!==receiptId&&doc.kind==='receipt'&&doc.status==='received'&&doc.sourceDocumentId===receipt.sourceDocumentId))throw new Error(receiptConflict);
    const order=documents.find(doc=>doc.id===receipt.sourceDocumentId&&doc.kind==='order');
    if(!order||order.status!=='confirmed'||order.supplierId!==receipt.supplierId||(order.warehouseId&&order.warehouseId!==receipt.warehouseId)||
      order.globalDiscount!==receipt.globalDiscount||order.lines.length!==receipt.lines.length||order.lines.some((line,i)=>{
        const saved=receipt.lines[i];
        return line.productId!==saved.productId||line.quantity!==saved.quantity||line.unitCost!==saved.unitCost||line.discount!==saved.discount;
      }))throw new Error(invalidBatch);
  }
  return receipt;
}

export function purchaseTotals(doc: PurchaseDocument) {
  if(doc.kind==='receipt'&&doc.receiptBatch===true&&doc.lines.every(line=>line.receiptPricing&&validReceiptPricing(line.receiptPricing,line.discount))){
    const subtotal=doc.lines.reduce((sum,line)=>sum+line.receiptPricing!.grossCentimes-Math.round(line.discount*100),0);
    const discount=doc.lines.reduce((sum,line)=>sum+line.receiptPricing!.globalCentimes,0);
    return {subtotal:subtotal/100,discount:discount/100,total:(subtotal-discount)/100};
  }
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
    if (!Number.isFinite(line.discount) || line.discount < 0 || !(doc.receiptBatch===true&&line.receiptPricing&&validReceiptPricing(line.receiptPricing,line.discount))&&line.discount > line.quantity * line.unitCost) errors.push(`التخفيض غير صحيح فالسطر ${i + 1}`);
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
