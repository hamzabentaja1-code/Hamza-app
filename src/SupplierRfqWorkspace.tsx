import React,{useRef,useState} from 'react';
import {Alert,Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {translate,type AppLanguage} from './i18n';
import {
  createSupplierRfq,createSupplierRfqOffer,parseRfqPrice,supplierRfqOrderLines,
  type SupplierRfq,type SupplierRfqLine,type SupplierRfqOffer,type SupplierRfqOrderLine,
} from './domain/supplier-rfq';

type Contact={id:number;name:string};

type Props={
  language:AppLanguage;
  products:readonly Contact[];
  suppliers:readonly Contact[];
  requests:readonly SupplierRfq[];
  onChange:React.Dispatch<React.SetStateAction<SupplierRfq[]>>;
  onConvert:(supplierId:number,lines:SupplierRfqOrderLine[],requestId:number)=>number|undefined;
  onPdf:(title:string,counterparty:string,lines:string[],total?:number)=>void;
};

const gold='#D6AE55';
const mad=(centimes:number)=>(centimes/100).toFixed(2)+' DH';
const byName=(contacts:readonly Contact[],query:string)=>{
  const target=query.trim().toLowerCase();
  return contacts.filter(item=>item.name.toLowerCase().includes(target)).slice(0,12);
};

export default function SupplierRfqWorkspace({language,products,suppliers,requests,onChange,onConvert,onPdf}:Props){
  const tr=(key:string)=>translate(language,key);
  const [productId,setProductId]=useState<number>();
  const [productQuery,setProductQuery]=useState('');
  const [quantity,setQuantity]=useState('1');
  const [lines,setLines]=useState<SupplierRfqLine[]>([]);
  const [requestId,setRequestId]=useState<number>();
  const [supplierId,setSupplierId]=useState<number>();
  const [supplierQuery,setSupplierQuery]=useState('');
  const [prices,setPrices]=useState<string[]>([]);
  const conversionLocks=useRef(new Set<number>());
  const lastRequestId=useRef(0);
  const request=requests.find(item=>item.id===requestId);
  const supplier=suppliers.find(item=>item.id===supplierId);

  const showError=(error:unknown)=>Alert.alert(tr('معلومات ناقصة'),tr(error instanceof Error?error.message:'راجع المعلومات.'));

  const clearOffer=()=>{
    setSupplierId(undefined);
    setSupplierQuery('');
    setPrices([]);
  };

  const openRequest=(id:number|undefined)=>{
    clearOffer();
    setRequestId(id);
  };

  const addLine=()=>{
    const product=products.find(item=>item.id===productId);
    const qty=Number(quantity);
    if(!product||!Number.isSafeInteger(qty)||qty<=0||lines.some(line=>line.productId===product.id)){
      showError(new Error('ضيف منتجات مختلفة وكميات صحيحة للطلب.'));
      return;
    }
    setLines(items=>[...items,{productId:product.id,productName:product.name,qty}]);
    setProductId(undefined);
    setProductQuery('');
    setQuantity('1');
  };

  const saveRequest=()=>{
    try{
      const id=requests.reduce((next,item)=>Math.max(next,item.id+1),Math.max(Date.now(),lastRequestId.current+1));
      const item=createSupplierRfq(id,new Date().toLocaleDateString('fr-MA'),lines);
      lastRequestId.current=id;
      onChange(items=>[item,...items]);
      setLines([]);
      openRequest(item.id);
    }catch(error){showError(error);}
  };

  const selectSupplier=(contact:Contact)=>{
    if(!request)return;
    const previous=request.offers.find(offer=>offer.supplierId===contact.id);
    setSupplierId(contact.id);
    setSupplierQuery(contact.name);
    setPrices(request.lines.map((_,index)=>previous?(previous.unitCostsCentimes[index]/100).toFixed(2):''));
  };

  const saveOffer=()=>{
    if(!request||!supplier||request.convertedOrderId!==undefined||conversionLocks.current.has(request.id))return;
    try{
      const offer=createSupplierRfqOffer(request,supplier,prices.map(parseRfqPrice));
      onChange(items=>items.map(item=>item.id!==request.id||item.convertedOrderId!==undefined?item:{
        ...item,offers:[...item.offers.filter(row=>row.supplierId!==offer.supplierId),offer],
      }));
      clearOffer();
    }catch(error){showError(error);}
  };

  const printRequest=(item:SupplierRfq,offer?:SupplierRfqOffer)=>{
    const content=[`DP-${item.id} · ${item.date}`];
    if(offer)content.push(`${tr('المورد')} · ${offer.supplierName}`);
    content.push(...item.lines.map((line,index)=>{
      const label=`${line.productName} × ${line.qty}`;
      return offer?`${label} · ${mad(offer.unitCostsCentimes[index])} · ${mad(offer.unitCostsCentimes[index]*line.qty)}`:label;
    }));
    onPdf(tr(offer?'عرض أثمان المورد':'طلب أثمان'),'',content,offer?.totalCentimes===undefined?undefined:offer.totalCentimes/100);
  };

  const convertOffer=(item:SupplierRfq,offer:SupplierRfqOffer)=>{
    const contact=suppliers.find(row=>row.id===offer.supplierId);
    if(!contact||conversionLocks.current.has(item.id))return;
    Alert.alert(tr('تحويل لطلب شراء'),contact.name,[
      {text:tr('إلغاء'),style:'cancel'},
      {text:tr('تأكيد'),onPress:()=>{
        if(conversionLocks.current.has(item.id))return;
        conversionLocks.current.add(item.id);
        try{
          const orderId=onConvert(contact.id,supplierRfqOrderLines(item,contact.id),item.id);
          if(orderId===undefined){conversionLocks.current.delete(item.id);return;}
          onChange(items=>items.map(row=>row.id===item.id?{...row,convertedOrderId:orderId,selectedSupplierId:contact.id}:row));
          clearOffer();
        }catch(error){
          conversionLocks.current.delete(item.id);
          showError(error);
        }
      }},
    ]);
  };

  return <>
    {!request?<View style={styles.panel}>
      <Text style={styles.heading}>{tr('طلب أثمان جديد')}</Text>
      <TextInput testID="rfq-product-search" value={productQuery} onChangeText={value=>{setProductQuery(value);setProductId(undefined);}}
        placeholder={tr('اختار المنتج')} placeholderTextColor="#AAA" style={styles.input}/>
      {productId===undefined&&byName(products,productQuery).map(product=><Pressable key={product.id} style={styles.choice}
        testID={`rfq-product-${product.id}`} onPress={()=>{setProductId(product.id);setProductQuery(product.name);}}>
        <Text style={styles.text}>{product.name}</Text>
      </Pressable>)}
      <TextInput testID="rfq-line-quantity" value={quantity} onChangeText={setQuantity} keyboardType="number-pad"
        accessibilityLabel={tr('الكمية')} style={styles.input}/>
      <Pressable testID="rfq-add-line" style={styles.choice} onPress={addLine}>
        <Text style={styles.link}>{tr('زيد المنتج للطلب')}</Text>
      </Pressable>
      {lines.map(line=><View key={line.productId} style={[styles.choice,styles.row]}>
        <Text style={styles.text}>{line.productName} × {line.qty}</Text>
        <Pressable onPress={()=>setLines(items=>items.filter(row=>row.productId!==line.productId))}>
          <Text style={styles.link}>{tr('حذف')}</Text>
        </Pressable>
      </View>)}
      <Pressable testID="rfq-save" style={styles.button} onPress={saveRequest}>
        <Text style={styles.buttonText}>{tr('حفظ طلب الأثمان')}</Text>
      </Pressable>
    </View>:<View style={styles.panel}>
      <Text style={styles.heading}>DP-{request.id}</Text>
      <Text style={styles.text}>{request.date}</Text>
      {request.lines.map(line=><Text style={styles.text} key={line.productId}>{line.productName} × {line.qty}</Text>)}
      <Pressable testID="rfq-pdf" style={styles.choice} onPress={()=>printRequest(request)}><Text style={styles.link}>PDF</Text></Pressable>
      {request.convertedOrderId!==undefined&&<Text testID="rfq-converted-order" style={styles.link}>
        {tr('طلب الشراء المرتبط')} · BCF-{request.convertedOrderId}
      </Text>}
      {request.convertedOrderId===undefined&&<>
        <Text style={styles.heading}>{tr('سجل عرض المورد')}</Text>
        <TextInput testID="rfq-supplier-search" value={supplierQuery}
          onChangeText={value=>{setSupplierQuery(value);setSupplierId(undefined);setPrices([]);}}
          placeholder={tr('المورد')} placeholderTextColor="#AAA" style={styles.input}/>
        {!supplier&&byName(suppliers,supplierQuery).map(contact=><Pressable key={contact.id} style={styles.choice}
          testID={`rfq-supplier-${contact.id}`} onPress={()=>selectSupplier(contact)}>
          <Text style={styles.text}>{contact.name}</Text>
        </Pressable>)}
        {supplier&&<>
          {request.lines.map((line,index)=><View key={line.productId}>
            <Text style={styles.text}>{line.productName}</Text>
            <TextInput testID={`rfq-unit-price-${index}`} keyboardType="decimal-pad" value={prices[index]||''}
              accessibilityLabel={tr('ثمن الوحدة')+' · '+line.productName}
              placeholder={tr('ثمن الوحدة')} placeholderTextColor="#AAA" style={styles.input}
              onChangeText={value=>setPrices(current=>current.map((price,position)=>position===index?value:price))}/>
          </View>)}
          <Pressable testID="rfq-save-offer" style={styles.button} onPress={saveOffer}>
            <Text style={styles.buttonText}>{tr('حفظ عرض المورد')}</Text>
          </Pressable>
        </>}
      </>}
      <Text style={styles.heading}>{tr('مقارنة الأثمان')}</Text>
      {request.offers.length===0&&<Text style={styles.text}>{tr('مازال ما تسجل حتى عرض من الموردين.')}</Text>}
      {[...request.offers].sort((left,right)=>left.totalCentimes-right.totalCentimes).map(offer=>{
        const contact=suppliers.find(row=>row.id===offer.supplierId);
        const selected=request.selectedSupplierId===offer.supplierId;
        return <View key={offer.supplierId} style={styles.choice}>
          <Text style={styles.text}>{contact?.name||offer.supplierName} · {mad(offer.totalCentimes)}</Text>
          {selected&&<Text style={styles.link}>{tr('العرض المختار')}</Text>}
          {request.lines.map((line,index)=><Text style={styles.text} key={line.productId}>
            {line.productName} × {line.qty} · {mad(offer.unitCostsCentimes[index])}
          </Text>)}
          <View style={styles.row}>
            <Pressable style={styles.choice} onPress={()=>printRequest(request,offer)}><Text style={styles.link}>PDF</Text></Pressable>
            {request.convertedOrderId===undefined&&contact&&<Pressable testID="rfq-convert" style={styles.choice}
              onPress={()=>convertOffer(request,offer)}><Text style={styles.link}>{tr('تحويل لطلب شراء')}</Text></Pressable>}
          </View>
        </View>;
      })}
      <Pressable testID="rfq-new" style={styles.choice} onPress={()=>openRequest(undefined)}>
        <Text style={styles.link}>{tr('طلب أثمان جديد')}</Text>
      </Pressable>
    </View>}
    <View style={styles.panel}>
      <Text style={styles.heading}>{tr('طلبات الأثمان')}</Text>
      {requests.length===0&&<Text style={styles.text}>{tr('مازال ما كاين حتى طلب أثمان.')}</Text>}
      {requests.map(item=><Pressable key={item.id} style={styles.choice} onPress={()=>openRequest(item.id)}>
        <Text style={styles.text}>DP-{item.id} · {item.date} · {item.lines.length} {tr('منتجات')}</Text>
      </Pressable>)}
    </View>
  </>;
}

const styles=StyleSheet.create({
  panel:{backgroundColor:'#1B1B1B',borderColor:'#444',borderWidth:1,borderRadius:13,padding:14,marginBottom:10,gap:9},
  heading:{color:gold,fontSize:18,fontWeight:'800',marginVertical:2},
  input:{backgroundColor:'#111',borderColor:'#555',borderWidth:1,borderRadius:9,padding:10,color:'#FFF'},
  choice:{borderWidth:1,borderColor:'#555',borderRadius:8,padding:9,gap:5},
  row:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',alignItems:'center',gap:8},
  button:{backgroundColor:gold,borderRadius:9,padding:11,alignItems:'center'},
  buttonText:{color:'#151515',fontWeight:'800'},
  text:{color:'#EEE'},
  link:{color:gold,fontWeight:'700'},
});
