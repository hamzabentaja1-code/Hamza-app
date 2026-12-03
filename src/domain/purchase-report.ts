import {filterByDateRange,validateDateRange} from '../report-filters';
import {supplierPurchaseTotal,type SupplierAccountPayment} from '../supplier-account';

export type PurchaseReportPurchase={
  id:number;
  date:string;
  supplierName:string;
  productName:string;
  qty:number;
  total:number;
  supplierInvoicePayableCentimes?:number;
  supplierInvoice?:{number:string};
  supplierOrderId?:number;
  receiptGroupId?:number;
};
export type PurchaseReportFilters={from:string;to:string;supplierName:string};
type ReceiptValue={
  entry:PurchaseReportPurchase;
  reference:string;
  receiptCentimes:number;
  payableCentimes:number;
};
type PaymentValue={
  entry:SupplierAccountPayment;
  kind:'linked'|'opening'|'unlinked';
  amountCentimes:number;
  purchaseReference?:string;
  supplierInvoiceNumber?:string;
};
type PurchaseReportSupplier={
  supplierName:string;
  receiptCentimes:number;
  payableCentimes:number;
  linkedPaymentCentimes:number;
  openingPaymentCentimes:number;
  unlinkedPaymentCentimes:number;
};
export type PurchaseReport={
  receipts:ReceiptValue[];
  payments:PaymentValue[];
  suppliers:PurchaseReportSupplier[];
  totals:Omit<PurchaseReportSupplier,'supplierName'>;
};

const referenceFor=(row:PurchaseReportPurchase)=>row.receiptGroupId!==undefined||row.supplierOrderId!==undefined
  ? 'BR-'+(row.receiptGroupId??row.id)
  : String(row.id);
const moneyCentimes=(amount:number)=>Math.round(amount*100);
const zeroValues=()=>({
  receiptCentimes:0,payableCentimes:0,linkedPaymentCentimes:0,openingPaymentCentimes:0,unlinkedPaymentCentimes:0,
});

export function buildPurchaseReport(
  purchases:readonly PurchaseReportPurchase[],
  supplierPayments:readonly SupplierAccountPayment[],
  filters:PurchaseReportFilters,
):PurchaseReport{
  const errors=validateDateRange(filters.from,filters.to);
  if(errors.length)throw new Error(errors[0]);
  const hasDateRange=Boolean(filters.from.trim()||filters.to.trim());
  const filterRecords=<T extends {date:string;supplierName:string}>(rows:readonly T[])=>{
    const forSupplier=rows.filter(row=>!filters.supplierName||row.supplierName===filters.supplierName);
    return hasDateRange?filterByDateRange(forSupplier,filters.from,filters.to):forSupplier;
  };
  const purchasesById=new Map(purchases.map(row=>[row.id,row]));
  const receipts=filterRecords(purchases).map(row=>({
    entry:row,reference:referenceFor(row),receiptCentimes:moneyCentimes(row.total),
    payableCentimes:moneyCentimes(supplierPurchaseTotal(row)),
  }));
  const payments=filterRecords(supplierPayments).map<PaymentValue>(entry=>{
    const purchase=entry.purchaseId===undefined?undefined:purchasesById.get(entry.purchaseId);
    const linked=purchase?.supplierName===entry.supplierName?purchase:undefined;
    return {
      entry,kind:linked?'linked':entry.openingBalanceAppliedCentimes!==undefined?'opening':'unlinked',
      amountCentimes:moneyCentimes(entry.amount),
      purchaseReference:linked?referenceFor(linked):undefined,supplierInvoiceNumber:linked?.supplierInvoice?.number,
    };
  });

  const supplierRows=new Map<string,PurchaseReportSupplier>();
  const totals=zeroValues();
  const rowFor=(supplierName:string)=>{
    const existing=supplierRows.get(supplierName);
    if(existing)return existing;
    const row={supplierName,...zeroValues()};
    supplierRows.set(supplierName,row);
    return row;
  };
  for(const receipt of receipts){
    const row=rowFor(receipt.entry.supplierName);
    row.receiptCentimes+=receipt.receiptCentimes;
    row.payableCentimes+=receipt.payableCentimes;
    totals.receiptCentimes+=receipt.receiptCentimes;
    totals.payableCentimes+=receipt.payableCentimes;
  }
  for(const payment of payments){
    const key=payment.kind==='linked'?'linkedPaymentCentimes':payment.kind==='opening'?'openingPaymentCentimes':'unlinkedPaymentCentimes';
    rowFor(payment.entry.supplierName)[key]+=payment.amountCentimes;
    totals[key]+=payment.amountCentimes;
  }

  return {
    receipts,payments,totals,
    suppliers:[...supplierRows.values()].sort((left,right)=>left.supplierName.localeCompare(right.supplierName)),
  };
}
