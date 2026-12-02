import {sameCommercialLineage,type DocumentLineage} from './document-conversion';

type OrderLinkedDocument=DocumentLineage & {type:string;number:string};

/** Match persisted quote or standalone order lineage without conflating the two. */
export function customerOrderLinks<T extends OrderLinkedDocument>(order:TrackedSalesDocument,documents:readonly T[]){
  const related=documents.filter(document=>sameCommercialLineage(document,order));
  const delivery=related.find(document=>document.type==='delivery');
  const invoice=related.find(document=>document.type==='invoice');
  const canConvert=order.status!=='ملغى';
  return {delivery,invoice,canCreateDelivery:canConvert&&!delivery,canCreateInvoice:canConvert&&!invoice};
}

export type TrackedSalesDocument=DocumentLineage & {type:'customer_order';status:string};

const transitions:Record<TrackedSalesDocument['type'],Record<string,string[]>>={
  customer_order:{'مؤكد':['قيد التجهيز','ملغى'],'قيد التجهيز':['جاهز','ملغى'],'جاهز':['مسلم','ملغى'],'مسلم':[],'ملغى':[]},
};

export function allowedTrackedSalesDocumentStatuses(document:TrackedSalesDocument,hasLinkedDelivery:boolean):string[]{
  return (transitions[document.type]?.[document.status]||[]).filter(status=>status!=='مسلم'||hasLinkedDelivery);
}

export function changeTrackedSalesDocumentStatus(
  document:TrackedSalesDocument,
  next:string,
  hasLinkedDelivery:boolean,
):TrackedSalesDocument{
  if(!transitions[document.type]?.[document.status]?.includes(next))throw new Error('تغيير حالة الوثيقة غير مسموح');
  if(document.type==='customer_order'&&next==='مسلم'&&!hasLinkedDelivery)throw new Error('سجل سند الخروج قبل اعتبار الطلب مسلماً');
  return {...document,status:next};
}
