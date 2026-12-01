export type SupplierRfqLine = {productId:number;productName:string;qty:number};
export type SupplierRfqOrderLine = SupplierRfqLine & {unitCost:number};
export type SupplierRfqOffer = {supplierId:number;supplierName:string;unitCostsCentimes:number[];totalCentimes:number};
export type SupplierRfq = {
  id:number;
  date:string;
  lines:SupplierRfqLine[];
  offers:SupplierRfqOffer[];
  convertedOrderId?:number;
  selectedSupplierId?:number;
};

const positiveInteger=(value:unknown):value is number=>
  typeof value==='number'&&Number.isSafeInteger(value)&&value>0;

const validLines=(lines:readonly SupplierRfqLine[])=>lines.length>0&&
  lines.every(line=>positiveInteger(line.productId)&&typeof line.productName==='string'&&line.productName.trim()&&positiveInteger(line.qty))&&
  new Set(lines.map(line=>line.productId)).size===lines.length;

export function createSupplierRfq(
  id:number,
  date:string,
  lines:readonly SupplierRfqLine[],
):SupplierRfq{
  if(!positiveInteger(id)||!date.trim()||!validLines(lines)){
    throw new Error('ضيف منتجات مختلفة وكميات صحيحة للطلب.');
  }
  return {id,date,lines:lines.map(line=>({...line})),offers:[]};
}

export function parseRfqPrice(value:string):number{
  const amount=value.trim().replace(',','.');
  if(!/^\d+(\.\d{1,2})?$/.test(amount))throw new Error('دخل ثمن صالح لكل منتج.');
  const [whole,fraction='']=amount.split('.');
  const centimes=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(centimes))throw new Error('دخل ثمن صالح لكل منتج.');
  return centimes;
}

export function createSupplierRfqOffer(
  request:SupplierRfq,
  supplier:{id:number;name:string},
  unitCostsCentimes:readonly number[],
):SupplierRfqOffer{
  if(!positiveInteger(supplier.id)||!supplier.name.trim()||
    unitCostsCentimes.length!==request.lines.length||
    unitCostsCentimes.some(amount=>!Number.isSafeInteger(amount)||amount<0)){
    throw new Error('اختار المورد ودخل ثمن كل منتج.');
  }
  const totalCentimes=request.lines.reduce((sum,line,index)=>sum+line.qty*unitCostsCentimes[index],0);
  if(!Number.isSafeInteger(totalCentimes))throw new Error('المجموع كبير بزاف.');
  return {
    supplierId:supplier.id,supplierName:supplier.name,
    unitCostsCentimes:[...unitCostsCentimes],totalCentimes,
  };
}

export function supplierRfqOrderLines(request:SupplierRfq,supplierId:number):SupplierRfqOrderLine[]{
  if(request.convertedOrderId!==undefined)throw new Error('هاد الطلب تحول لطلب شراء.');
  const offer=request.offers.find(item=>item.supplierId===supplierId);
  if(!offer)throw new Error('اختار عرض أثمان صالح.');
  return request.lines.map((line,index)=>({...line,unitCost:offer.unitCostsCentimes[index]/100}));
}

const isRecord=(value:unknown):value is Record<string,unknown>=>
  !!value&&typeof value==='object'&&!Array.isArray(value);

export function normalizeSupplierRfqs(value:unknown):SupplierRfq[]{
  if(!Array.isArray(value))return [];
  const seenRequests=new Set<number>();
  return value.flatMap(row=>{
    if(!isRecord(row)||!positiveInteger(row.id)||seenRequests.has(row.id)||
      typeof row.date!=='string'||!row.date.trim()||!Array.isArray(row.lines)||
      !row.lines.every(isRecord)||!validLines(row.lines as SupplierRfqLine[]))return [];

    seenRequests.add(row.id);
    const request=createSupplierRfq(row.id,row.date,row.lines as SupplierRfqLine[]);
    const seenOffers=new Set<number>();
    if(Array.isArray(row.offers)){
      for(const offer of row.offers){
        if(!isRecord(offer)||!positiveInteger(offer.supplierId)||seenOffers.has(offer.supplierId)||
          typeof offer.supplierName!=='string'||!Array.isArray(offer.unitCostsCentimes))continue;
        try{
          request.offers.push(createSupplierRfqOffer(request,{id:offer.supplierId,name:offer.supplierName},offer.unitCostsCentimes));
          seenOffers.add(offer.supplierId);
        }catch{
          // A malformed response does not make the original request unusable.
        }
      }
    }
    if(positiveInteger(row.convertedOrderId))request.convertedOrderId=row.convertedOrderId;
    if(request.convertedOrderId&&positiveInteger(row.selectedSupplierId))request.selectedSupplierId=row.selectedSupplierId;
    return [request];
  });
}
