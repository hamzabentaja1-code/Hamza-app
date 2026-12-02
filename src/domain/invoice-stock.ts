import {sameCommercialLineage,type DocumentKind,type DocumentLineage} from './document-conversion';
import type {StockMovement} from '../inventory';

type PostedDocument=DocumentLineage & {id:number;type:DocumentKind};

/** Preserve legacy delivery semantics; invoices only suppress a delivery if they posted actual stock. */
export function shouldSkipCommercialStock(
  type:'invoice'|'delivery',lineage:DocumentLineage,documents:readonly PostedDocument[],movements:readonly StockMovement[],
):boolean {
  return documents.some(document=>sameCommercialLineage(document,lineage)&&(
    type==='invoice'?document.type==='delivery':
      document.type==='invoice'&&movements.some(move=>move.kind==='sale'&&move.id.startsWith('invoice-'+document.id+'-'))
  ));
}

export type InvoiceStockLine = {productId:number;qty:number};
export type InvoiceStockDeduction = {productId:number;quantity:number};

/** Builds one stock issue per invoice product, skipping quotes already issued on a delivery note. */
export function planInvoiceStockDeduction(lines:readonly InvoiceStockLine[],alreadyDelivered:boolean):InvoiceStockDeduction[] {
  if(alreadyDelivered)return [];
  const quantities=new Map<number,number>();
  for(const line of lines){
    if(!Number.isSafeInteger(line.productId)||line.productId<=0)continue;
    if(!Number.isFinite(line.qty)||line.qty<=0)throw new Error('الكمية خاصها تكون أكبر من صفر.');
    quantities.set(line.productId,(quantities.get(line.productId)||0)+line.qty);
  }
  return Array.from(quantities,([productId,quantity])=>({productId,quantity}));
}
