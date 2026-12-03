import {sameCommercialLineage,type ConversionLine,type DocumentLineage} from './document-conversion';
import {parseQuoteDecimal} from './quote-calculator';

/** Source line index, not product ID: one SKU can appear at more than one price. */
export type CustomerDeliveryLine = ConversionLine & {sourceLineIndex:number};
export type CustomerDeliveryBatchFields = {
  deliveryBatch: {version:1;warehouseId:string};
  lines:CustomerDeliveryLine[];
};

type DeliverySource = DocumentLineage & {
  status?:string;customerName:string;total:number;discountCentimes?:number;
  lines:readonly ConversionLine[];
};
type PostedSalesRecord = DocumentLineage & {
  id:number;type:string;status?:string;customerName:string;total:number;discountCentimes?:number;
  lines:readonly (ConversionLine & {sourceLineIndex?:number})[];
  deliveryBatch?:CustomerDeliveryBatchFields['deliveryBatch'];sourceDeliveryId?:number;
};
export type CustomerDeliveryProgress = {
  mode:'open'|'batches'|'legacy';
  lines:{sourceLineIndex:number;orderedMilli:number;deliveredMilli:number;remainingMilli:number;awaitingInvoiceMilli:number}[];
  canDeliver:boolean;
  fullyDelivered:boolean;
};

const invalidSource='تعذر تحديد سطور الطلب الأصلي.';
const invalidHistory='تعذر التحقق من التسليمات المسجلة لهاد الطلب.';
const invalidQty='دخل كمية صحيحة ما كتفوتش الباقي للتسليم.';
const legacyBlocked='هاد الطلب فيه فاتورة كاملة أو سند خروج قديم. التسليم على دفعات ما متاحش.';
const closedOrder='الطلب مسدود وما يمكنش نسجلو تسليم آخر.';
const noLines='اختار كمية للتسليم فسطر واحد على الأقل.';

function scaled(value:number,factor:number,error:string){
  const result=Math.round(value*factor);
  if(!Number.isSafeInteger(result)||value<0||Math.abs(value-result/factor)>1e-8)throw new Error(error);
  return result;
}
function add(first:number,second:number,error:string){
  const sum=first+second;
  if(!Number.isSafeInteger(sum))throw new Error(error);
  return sum;
}
function share(total:number,part:number,whole:number){
  if(!whole)return 0;
  return Number((BigInt(total)*BigInt(part)*2n+BigInt(whole))/(BigInt(whole)*2n));
}

function deliveryState(source:DeliverySource,records:readonly PostedSalesRecord[]){
  if(!source.lines.length||!source.customerName.trim()||!sameCommercialLineage(source,source))throw new Error(invalidSource);
  const lines=source.lines.map(line=>{
    const ordered=scaled(line.qty,1000,invalidSource);
    if(!ordered||!Number.isSafeInteger(line.productId)||line.productId<=0||!line.productName.trim())throw new Error(invalidSource);
    scaled(line.unitPrice,100,invalidSource);
    return {ordered,gross:scaled(line.total,100,invalidSource),delivered:0,postedGross:0};
  });
  const subtotal=lines.reduce((sum,line)=>add(sum,line.gross,invalidSource),0);
  const discount=source.discountCentimes??0;
  if(!Number.isSafeInteger(discount)||discount<0||discount>subtotal||
    subtotal-discount!==scaled(source.total,100,invalidSource))throw new Error(invalidSource);
  const related=records.filter(record=>sameCommercialLineage(record,source));
  const deliveries=related.filter(record=>record.type==='delivery');
  const batches=deliveries.filter(record=>record.deliveryBatch!==undefined);
  const fullInvoices=related.filter(record=>record.type==='invoice'&&record.sourceDeliveryId===undefined);
  const mode=batches.length?'batches':deliveries.length||fullInvoices.length?'legacy':'open';
  if(batches.length&&(batches.length!==deliveries.length||fullInvoices.length))throw new Error(invalidHistory);
  const ids=new Set<number>();
  let postedTotal=0,postedDiscount=0;
  for(const delivery of batches){
    if(delivery.deliveryBatch?.version!==1||!delivery.deliveryBatch.warehouseId?.trim()||
      delivery.customerName!==source.customerName||!delivery.lines.length||
      !Number.isSafeInteger(delivery.id)||delivery.id<=0||ids.has(delivery.id))throw new Error(invalidHistory);
    ids.add(delivery.id);
    const indices=new Set<number>();
    for(const line of delivery.lines){
      const index=line.sourceLineIndex;
      if(index===undefined||!Number.isSafeInteger(index)||!lines[index]||indices.has(index))throw new Error(invalidHistory);
      indices.add(index);
      const original=source.lines[index];
      if(line.productId!==original.productId||line.unitPrice!==original.unitPrice||line.productName!==original.productName)throw new Error(invalidHistory);
      const qty=scaled(line.qty,1000,invalidHistory);
      if(!qty||qty>lines[index].ordered-lines[index].delivered)throw new Error(invalidHistory);
      lines[index].delivered+=qty;
      lines[index].postedGross=add(lines[index].postedGross,scaled(line.total,100,invalidHistory),invalidHistory);
    }
    const batchSubtotal=delivery.lines.reduce((sum,line)=>add(sum,scaled(line.total,100,invalidHistory),invalidHistory),0);
    const batchDiscount=delivery.discountCentimes??0;
    if(!Number.isSafeInteger(batchDiscount)||batchDiscount<0||batchDiscount>batchSubtotal||
      batchSubtotal-batchDiscount!==scaled(delivery.total,100,invalidHistory))throw new Error(invalidHistory);
    postedTotal=add(postedTotal,batchSubtotal,invalidHistory);
    postedDiscount=add(postedDiscount,batchDiscount,invalidHistory);
  }
  let subtotalBefore=0,verifiedDiscount=0;
  const splits=lines.map(line=>{
    const lineDiscount=share(discount,subtotalBefore+line.gross,subtotal)-share(discount,subtotalBefore,subtotal);
    subtotalBefore+=line.gross;
    const grossBefore=share(line.gross,line.delivered,line.ordered);
    if(line.postedGross!==grossBefore)throw new Error(invalidHistory);
    const discountBefore=share(lineDiscount,grossBefore,line.gross);
    verifiedDiscount=add(verifiedDiscount,discountBefore,invalidHistory);
    return {...line,lineDiscount,grossBefore,discountBefore};
  });
  if(verifiedDiscount!==postedDiscount||splits.reduce((sum,line)=>sum+line.grossBefore,0)!==postedTotal)throw new Error(invalidHistory);
  return {mode,splits,hasLegacyFullDelivery:mode==='legacy'&&deliveries.length>0} as const;
}

/** Reads immutable records; does not assume an invoice on its own implies delivery. */
export function customerDeliveryProgress(source:DeliverySource,records:readonly PostedSalesRecord[]):CustomerDeliveryProgress{
  const state=deliveryState(source,records);
  const invoiceDeliveries=new Set(records.filter(record=>record.type==='invoice'&&sameCommercialLineage(record,source)).map(record=>record.sourceDeliveryId));
  const pending=state.splits.map(()=>0);
  for(const record of records){
    if(record.type!=='delivery'||!record.deliveryBatch||!sameCommercialLineage(record,source)||invoiceDeliveries.has(record.id))continue;
    for(const line of record.lines)pending[line.sourceLineIndex!]+=scaled(line.qty,1000,invalidHistory);
  }
  const lines=state.splits.map((line,sourceLineIndex)=>{
    const deliveredMilli=state.hasLegacyFullDelivery?line.ordered:line.delivered;
    return {sourceLineIndex,orderedMilli:line.ordered,deliveredMilli,remainingMilli:line.ordered-deliveredMilli,awaitingInvoiceMilli:pending[sourceLineIndex]};
  });
  const fullyDelivered=lines.every(line=>line.remainingMilli===0);
  return {mode:state.mode,lines,fullyDelivered,
    canDeliver:state.mode!=='legacy'&&!fullyDelivered&&source.status!=='ملغى'&&source.status!=='مسلم'&&source.status!=='ملغى الباقي'};
}

/** Plan one immutable delivery, before checking and posting stock in its selected warehouse. */
export function planCustomerDelivery(
  source:DeliverySource,records:readonly PostedSalesRecord[],quantities:readonly string[],warehouseId:string,
):CustomerDeliveryBatchFields & {customerName:string;total:number;discountCentimes?:number;fullyDelivered:boolean}{
  const state=deliveryState(source,records);
  if(state.mode==='legacy')throw new Error(legacyBlocked);
  if(source.status==='ملغى'||source.status==='مسلم'||source.status==='ملغى الباقي')throw new Error(closedOrder);
  if(!warehouseId.trim()||quantities.length!==source.lines.length)throw new Error(invalidQty);
  let subtotal=0,discount=0,fullyDelivered=true;
  const lines:CustomerDeliveryLine[]=[];
  for(let index=0;index<state.splits.length;index++){
    const line=state.splits[index],draft=quantities[index].trim();
    const qty=draft?parseQuoteDecimal(draft,3):0;
    if(qty===undefined||qty<0||qty>line.ordered-line.delivered)throw new Error(invalidQty);
    const progress=line.delivered+qty;
    if(progress<line.ordered)fullyDelivered=false;
    if(!qty)continue;
    const grossAfter=share(line.gross,progress,line.ordered);
    const gross=grossAfter-line.grossBefore;
    const apportionedDiscount=share(line.lineDiscount,grossAfter,line.gross)-line.discountBefore;
    subtotal=add(subtotal,gross,invalidSource);
    discount=add(discount,apportionedDiscount,invalidSource);
    lines.push({...source.lines[index],sourceLineIndex:index,qty:qty/1000,total:gross/100});
  }
  if(!lines.length)throw new Error(noLines);
  return {deliveryBatch:{version:1,warehouseId},customerName:source.customerName,lines,
    total:(subtotal-discount)/100,...(source.discountCentimes!==undefined?{discountCentimes:discount}:{}),fullyDelivered};
}

/** Invoice one posted delivery only, without posting its stock again. */
export function planCustomerDeliveryInvoice(source:DeliverySource,records:readonly PostedSalesRecord[],deliveryId:number){
  const state=deliveryState(source,records);
  if(state.mode!=='batches')throw new Error(invalidHistory);
  const delivery=records.find(item=>item.id===deliveryId&&item.type==='delivery'&&
    item.deliveryBatch&&sameCommercialLineage(item,source));
  if(!delivery)throw new Error(invalidHistory);
  if(records.some(item=>item.type==='invoice'&&item.sourceDeliveryId===deliveryId))throw new Error('تسجلات الفاتورة ديال هاد الدفعة من قبل.');
  return {sourceDeliveryId:deliveryId,customerName:delivery.customerName,total:delivery.total,
    ...(delivery.discountCentimes!==undefined?{discountCentimes:delivery.discountCentimes}:{}),
    lines:delivery.lines.map(line=>({...line}))};
}
