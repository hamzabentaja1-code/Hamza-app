export type ConversionLine = {
  productId:number;
  productName:string;
  qty:number;
  unitPrice:number;
  total:number;
};
export type QuoteForConversion = {
  id:number;
  productName:string;
  customerName:string;
  qty:number;
  unitPrice:number;
  total:number;
  discountCentimes?:number;
  validUntil?:string;
  notes?:string;
  lines?:ConversionLine[];
};
export type StockProduct = {id:number; qty:number};
export type DocumentKind = 'invoice'|'delivery'|'proforma'|'customer_order';
export type DocumentLineage = {sourceQuoteId?:number;sourceOrderId?:number};

/** Quote and standalone order IDs live in separate namespaces, even if their numbers collide. */
export function commercialLineageKey(source:DocumentLineage):string|undefined {
  if(Number.isSafeInteger(source.sourceOrderId)&&source.sourceOrderId!>0)return 'order:'+source.sourceOrderId;
  if(Number.isSafeInteger(source.sourceQuoteId)&&source.sourceQuoteId!==0)return 'quote:'+source.sourceQuoteId;
  return undefined;
}

export function sameCommercialLineage(a:DocumentLineage,b:DocumentLineage):boolean {
  const key=commercialLineageKey(a);
  return key!==undefined&&key===commercialLineageKey(b);
}

export function relatedCommercialDocuments<T extends DocumentLineage & {id:number}>(
  lineage:DocumentLineage,
  documents:readonly T[],
  excludeDocumentId?:number,
):T[]{
  return documents.filter(document=>document.id!==excludeDocumentId&&sameCommercialLineage(document,lineage));
}

export type ConvertedDocument = DocumentLineage & {
  id:number;
  number:string;
  type:DocumentKind;
  customerName:string;
  total:number;
  discountCentimes?:number;
  date:string;
  status:string;
  validUntil?:string;
  notes?:string;
  paymentDelayDays?:number;
  lines:ConversionLine[];
};
export type ExistingDocument = DocumentLineage & {type:DocumentKind};
export type ConversionResult = {
  document:ConvertedDocument;
  updatedProducts:StockProduct[];
};

export function isValidIsoDate(value:string):boolean {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date=new Date(value+'T00:00:00.000Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}

/** Creates a commercial snapshot. The caller owns invoice stock and financial posting. */
export function convertQuote(
  quote:QuoteForConversion,
  type:DocumentKind,
  documents:ExistingDocument[],
  products:StockProduct[],
  id:number,
  date:string,
  stockAlreadyIssued=false,
  lineage:DocumentLineage={sourceQuoteId:quote.id},
):ConversionResult {
  if(documents.some(d=>sameCommercialLineage(d,lineage)&&d.type===type)) {
    throw new Error('This quote has already been converted to this document type');
  }
  const lines=quote.lines?.length?quote.lines:[];
  let updatedProducts=products;
  if(type==='delivery'&&!stockAlreadyIssued) {
    if(!lines.length||lines.some(line=>!line.productId)) {
      throw new Error('A new quote with linked products is required for a delivery note');
    }
    const required=new Map<number,number>();
    lines.forEach(line=>required.set(line.productId,(required.get(line.productId)||0)+line.qty));
    const missing=Array.from(required.entries()).find(([productId,amount])=>{
      const product=products.find(p=>p.id===productId);
      return !product||product.qty<amount;
    });
    if(missing) throw new Error('Insufficient stock for product '+missing[0]);
    updatedProducts=products.map(product=>{
      const amount=required.get(product.id)||0;
      return amount?{...product,qty:product.qty-amount}:product;
    });
  }
  const documentLines=lines.length?lines:[{
    productId:0,productName:quote.productName,qty:quote.qty,
    unitPrice:quote.unitPrice,total:quote.total,
  }];
  const document:ConvertedDocument={
    id,
    number:(type==='invoice'?'FAC-':type==='delivery'?'BL-':type==='proforma'?'PRO-':'CMD-')+id,
    type,
    customerName:quote.customerName,
    total:quote.total,
    ...(quote.discountCentimes!==undefined?{discountCentimes:quote.discountCentimes}:{}),
    date,
    status:type==='customer_order'?'مؤكد':'صادرة',
    ...lineage,
    ...(type==='proforma'&&quote.validUntil?{validUntil:quote.validUntil}:{}),
    ...(quote.notes?.trim()?{notes:quote.notes.trim()}:{}),
    lines:documentLines.map(line=>({...line})),
  };
  return {document,updatedProducts};
}
