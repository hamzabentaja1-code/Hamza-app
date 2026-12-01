import type {CsvCell} from './csv-export';

export const BUSINESS_LEDGER_HEADERS:CsvCell[]=[
  'Type','ID','Date','Description','Party','Quantity','Unit cost DH','Unit price DH','Amount DH','Status / reference',
];

type LedgerInput={
  products:readonly {id:number;name:string;qty:number;costPrice?:number;price:number;reference?:string}[];
  sales:readonly {id:number;date:string;productName:string;customerName:string;qty:number;unitCost?:number;unitPrice:number;total:number;paymentMethod?:string}[];
  returns:readonly {id:number;date:string;number:string;saleId:number;productName:string;customerName:string;qty:number;total:number;restocked:boolean;invoiceAllocations?:{documentId:number;allocatedCentimes:number}[];unappliedCentimes?:number;refunds?:{id:number;amountCentimes:number;date:string;method:'cash'}[]}[];
  purchases:readonly {id:number;date:string;productName:string;supplierName:string;qty:number;unitCost:number;total:number;paidAmount?:number;paymentMethod?:string;bankAccountId?:string;supplierInvoicePayableCentimes?:number;supplierInvoice?:{number:string;date:string}}[];
  expenses:readonly {id:number;date:string;title:string;amount:number;category?:string;paymentMethod?:string;bankAccountId?:string}[];
  payments:readonly {id:number;date:string;customerName:string;amount:number;method:string;documentId?:number;bankAccountId?:string;allocations?:{documentId:number;amountCentimes:number}[]}[];
  supplierPayments:readonly {id:number;purchaseId?:number;openingBalanceAppliedCentimes?:number;date:string;supplierName:string;amount:number;method:string;reference?:string;bankAccountId?:string}[];
  bankTransfers?:readonly {id:string;bankAccountId:string;date:string;direction:'cash_to_bank'|'bank_to_cash';amountCentimes:number;description:string}[];
  receivables:readonly {customerName:string;outstandingCentimes:number;invoiceCount:number;customerCreditCentimes?:number}[];
};

/** One Excel-friendly ledger for the app's current product and financial records. */
export function buildBusinessLedgerRows(input:LedgerInput):CsvCell[][] {
  const rows:CsvCell[][]=[];
  for(const product of input.products) rows.push(['Stock',product.id,'',product.name,'',product.qty,product.costPrice??'',product.price,product.qty*product.price,product.reference??'']);
  for(const sale of input.sales) rows.push(['Sale',sale.id,sale.date,sale.productName,sale.customerName,sale.qty,sale.unitCost??'',sale.unitPrice,sale.total,sale.paymentMethod??'']);
  for(const item of input.returns){
    const allocated=item.invoiceAllocations?.reduce((sum,allocation)=>sum+allocation.allocatedCentimes,0)??0;
    rows.push(['Credit note',item.id,item.date,item.productName,item.customerName,-item.qty,'','',-item.total,`${item.number}; sale ${item.saleId}; allocated ${(allocated/100).toFixed(2)} DH; customer credit ${((item.unappliedCentimes??0)/100).toFixed(2)} DH; ${item.restocked?'restocked':'not restocked'}`]);
    for(const refund of item.refunds??[]) rows.push(['Customer refund',refund.id,refund.date,`Cash refund ${item.number}`,item.customerName,'','','',-(refund.amountCentimes/100),`cash; credit note ${item.number}`]);
  }
  for(const purchase of input.purchases){
    rows.push(['Purchase',purchase.id,purchase.date,purchase.productName,purchase.supplierName,purchase.qty,purchase.unitCost,purchase.unitCost,purchase.total,`initial paid ${purchase.paidAmount??0} DH${purchase.bankAccountId?`; bank ${purchase.bankAccountId}`:''}`]);
    const invoiceDifference=(purchase.supplierInvoicePayableCentimes??Math.round(purchase.total*100))-Math.round(purchase.total*100);
    if(invoiceDifference&&purchase.supplierInvoice)rows.push([
      'Supplier invoice adjustment',`invoice-${purchase.id}`,purchase.supplierInvoice.date,purchase.productName,
      purchase.supplierName,'','','',invoiceDifference/100,purchase.supplierInvoice.number,
    ]);
    if((purchase.paidAmount??0)>0)rows.push(['Supplier payment',`initial-${purchase.id}`,purchase.date,'Initial supplier payment',purchase.supplierName,'','','',-purchase.paidAmount!,`purchase ${purchase.id}; initial payment${purchase.paymentMethod?`; ${purchase.paymentMethod}`:''}${purchase.bankAccountId?`; bank ${purchase.bankAccountId}`:''}`]);
  }
  for(const expense of input.expenses) rows.push(['Expense',expense.id,expense.date,expense.title,'','','','',-expense.amount,`${expense.paymentMethod||''}${expense.category?'; category '+expense.category:''}${expense.bankAccountId?`; bank ${expense.bankAccountId}`:''}`]);
  for(const payment of input.payments){
    const allocations=payment.allocations?.map(item=>`invoice ${item.documentId}: ${(item.amountCentimes/100).toFixed(2)} DH`).join(', ');
    rows.push(['Payment',payment.id,payment.date,'Customer payment',payment.customerName,'','','',payment.amount,`${payment.method}${payment.bankAccountId?`; bank ${payment.bankAccountId}`:''}${allocations?`; ${allocations}`:payment.documentId?`; invoice ${payment.documentId}`:''}`]);
  }
  for(const payment of input.supplierPayments) rows.push(['Supplier payment',payment.id,payment.date,'Supplier payment',payment.supplierName,'','','',-payment.amount,`${payment.purchaseId===undefined?'opening balance':`purchase ${payment.purchaseId}`}; ${payment.method}${payment.bankAccountId?`; bank ${payment.bankAccountId}`:''}${payment.reference?`; ${payment.reference}`:''}`]);
  for(const transfer of input.bankTransfers??[]){
    const amount=transfer.amountCentimes/100;
    const cashOut=transfer.direction==='cash_to_bank';
    rows.push(['Cash-bank transfer',`${transfer.id}-cash`,transfer.date,cashOut?'Transfer from cash':'Transfer to cash','Cash register','','','',cashOut?-amount:amount,`bank ${transfer.bankAccountId}; paired ${transfer.id}`]);
    rows.push(['Cash-bank transfer',`${transfer.id}-bank`,transfer.date,transfer.description,transfer.bankAccountId,'','','',cashOut?amount:-amount,`cash register; paired ${transfer.id}`]);
  }
  for(const balance of input.receivables) rows.push(['Receivable','', '',`Open invoices (${balance.invoiceCount})`,balance.customerName,'','','',balance.outstandingCentimes/100,'']);
  for(const balance of input.receivables) if((balance.customerCreditCentimes??0)>0)rows.push(['Customer credit','', '', 'Unapplied credit note balance',balance.customerName,'','','',-(balance.customerCreditCentimes??0)/100,'Available for refund or future application']);
  return rows;
}
