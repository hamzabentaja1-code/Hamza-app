import React,{useMemo,useState} from 'react';
import {Alert,Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {translate,type AppLanguage} from './i18n';
import {validateDateRange} from './report-filters';
import {buildPurchaseReport,type PurchaseReportFilters,type PurchaseReportPurchase} from './domain/purchase-report';
import type {SupplierAccountPayment} from './supplier-account';
import type {CsvCell} from './domain/csv-export';

type Props={
  language:AppLanguage;
  purchases:readonly PurchaseReportPurchase[];
  supplierPayments:readonly SupplierAccountPayment[];
  onPdf:(title:string,counterparty:string,lines:string[],total?:number)=>void;
  onCsv:(filename:string,headers:CsvCell[],rows:CsvCell[][])=>void;
};

const emptyFilters:PurchaseReportFilters={from:'',to:'',supplierName:''};
const mad=(centimes:number)=>(centimes/100).toFixed(2)+' DH';
const labels={
  title:'تقرير المشتريات والأداءات',
  receipt:'قيمة الاستلام',
  payable:'قيمة المشتريات حسب الفواتير الحالية',
  linked:'أداءات مرتبطة بالمشتريات',
  opening:'أداءات الرصيد الافتتاحي',
  unlinked:'أداءات بلا مرجع شراء صالح',
} as const;

export default function PurchaseReportWorkspace({language,purchases,supplierPayments,onPdf,onCsv}:Props){
  const tr=(key:string)=>translate(language,key);
  const [draft,setDraft]=useState(emptyFilters);
  const [filters,setFilters]=useState(emptyFilters);
  const [search,setSearch]=useState('');
  const [choosingSupplier,setChoosingSupplier]=useState(false);
  const report=useMemo(()=>buildPurchaseReport(purchases,supplierPayments,filters),[purchases,supplierPayments,filters]);
  const suppliers=useMemo(()=>[...new Set([...purchases.map(item=>item.supplierName),...supplierPayments.map(item=>item.supplierName)])]
    .filter(name=>Boolean(name.trim())).sort((left,right)=>left.localeCompare(right)),[purchases,supplierPayments]);
  const matchingSuppliers=suppliers.filter(name=>name.toLowerCase().includes(search.trim().toLowerCase())).slice(0,12);

  const showFilter=()=>{
    const errors=validateDateRange(draft.from,draft.to);
    if(errors.length){Alert.alert(tr('معلومات ناقصة'),tr(errors[0]));return;}
    setFilters({from:draft.from.trim(),to:draft.to.trim(),supplierName:draft.supplierName});
    setChoosingSupplier(false);
  };
  const clearFilter=()=>{
    setDraft(emptyFilters);
    setFilters(emptyFilters);
    setSearch('');
    setChoosingSupplier(false);
  };
  const chooseSupplier=(supplierName:string)=>{
    setDraft(current=>({...current,supplierName}));
    setChoosingSupplier(false);
    setSearch('');
  };

  const supplierLabel=filters.supplierName||tr('كل الموردين');
  const periodLabel=filters.from||filters.to
    ? tr('الفترة المحددة')+' · '+(filters.from||'—')+' → '+(filters.to||'—')
    : tr('كل الفترات');
  const paymentLabel=(kind:'linked'|'opening'|'unlinked')=>tr(labels[kind]);

  const savePdf=()=>{
    const summary=[
      supplierLabel,periodLabel,
      `${tr(labels.receipt)} · ${mad(report.totals.receiptCentimes)}`,
      `${tr(labels.payable)} · ${mad(report.totals.payableCentimes)}`,
      `${tr(labels.linked)} · ${mad(report.totals.linkedPaymentCentimes)}`,
      `${tr(labels.opening)} · ${mad(report.totals.openingPaymentCentimes)}`,
    ];
    if(report.totals.unlinkedPaymentCentimes)summary.push(tr(labels.unlinked)+' · '+mad(report.totals.unlinkedPaymentCentimes));
    const receiptLines=report.receipts.map(({entry,reference,receiptCentimes,payableCentimes})=>
      [entry.date,entry.supplierName,reference,entry.supplierInvoice?.number,entry.productName+' × '+entry.qty,
        tr(labels.receipt)+' '+mad(receiptCentimes),tr(labels.payable)+' '+mad(payableCentimes)].filter(Boolean).join(' · '));
    const paymentLines=report.payments.map(({entry,kind,amountCentimes,purchaseReference,supplierInvoiceNumber})=>
      [entry.date,entry.supplierName,paymentLabel(kind),String(entry.id),purchaseReference,supplierInvoiceNumber,
        tr(entry.method),entry.reference,mad(amountCentimes)].filter(Boolean).join(' · '));
    onPdf(tr(labels.title),'',[...summary,...receiptLines,...paymentLines]);
  };

  const saveCsv=()=>{
    const headers=['النوع','التاريخ','المورد','المرجع','مرجع الشراء','رقم فاتورة المورد','المنتج','الكمية',
      labels.receipt,labels.payable,'مبلغ الأداء','طريقة الأداء','مرجع الأداء'].map(tr);
    const rows:CsvCell[][]=[
      ...report.receipts.map(({entry,reference,receiptCentimes,payableCentimes})=>[
        tr('شراء'),entry.date,entry.supplierName,entry.id,reference,entry.supplierInvoice?.number,entry.productName,entry.qty,
        receiptCentimes/100,payableCentimes/100,'','','',
      ]),
      ...report.payments.map(({entry,kind,amountCentimes,purchaseReference,supplierInvoiceNumber})=>[
        paymentLabel(kind),entry.date,entry.supplierName,entry.id,purchaseReference,supplierInvoiceNumber,'','','','',
        amountCentimes/100,tr(entry.method),entry.reference,
      ]),
    ];
    onCsv('HamZa-supplier-purchases',headers,rows);
  };

  return <View style={styles.panel}>
    <Text style={styles.heading}>{tr(labels.title)}</Text>
    <View style={styles.row}>
      <TextInput testID="purchase-report-from" value={draft.from} style={styles.input} placeholderTextColor="#AAA"
        placeholder={tr('من تاريخ YYYY-MM-DD')} onChangeText={from=>setDraft(current=>({...current,from}))}/>
      <TextInput testID="purchase-report-to" value={draft.to} style={styles.input} placeholderTextColor="#AAA"
        placeholder={tr('إلى تاريخ YYYY-MM-DD')} onChangeText={to=>setDraft(current=>({...current,to}))}/>
    </View>
    <Pressable testID="purchase-report-supplier" style={styles.choice} onPress={()=>setChoosingSupplier(current=>!current)}>
      <Text style={styles.link}>{draft.supplierName||tr('كل الموردين')}</Text>
    </Pressable>
    {choosingSupplier&&<View style={styles.choice}>
      <TextInput value={search} placeholderTextColor="#AAA" placeholder={tr('بحث بالاسم')} style={styles.input} onChangeText={setSearch}/>
      <Pressable style={styles.choice} onPress={()=>chooseSupplier('')}><Text style={styles.link}>{tr('كل الموردين')}</Text></Pressable>
      {matchingSuppliers.map(name=><Pressable key={name} style={styles.choice} onPress={()=>chooseSupplier(name)}>
        <Text style={styles.text}>{name}</Text>
      </Pressable>)}
    </View>}
    <View style={styles.row}>
      <Pressable testID="purchase-report-apply" style={styles.choice} onPress={showFilter}>
        <Text style={styles.link}>{tr('تطبيق التصفية')}</Text>
      </Pressable>
      <Pressable style={styles.choice} onPress={clearFilter}><Text style={styles.link}>{tr('مسح التصفية')}</Text></Pressable>
    </View>
    <Text style={styles.note}>{supplierLabel} · {periodLabel}</Text>
    <Text testID="purchase-report-receipt-total" style={styles.text}>{tr(labels.receipt)} · {mad(report.totals.receiptCentimes)}</Text>
    <Text testID="purchase-report-payable-total" style={styles.text}>{tr(labels.payable)} · {mad(report.totals.payableCentimes)}</Text>
    <Text testID="purchase-report-linked-total" style={styles.text}>{tr(labels.linked)} · {mad(report.totals.linkedPaymentCentimes)}</Text>
    <Text style={styles.text}>{tr(labels.opening)} · {mad(report.totals.openingPaymentCentimes)}</Text>
    {report.totals.unlinkedPaymentCentimes>0&&<Text style={styles.text}>{tr(labels.unlinked)} · {mad(report.totals.unlinkedPaymentCentimes)}</Text>}
    <Text style={styles.note}>{tr('التصفية كتستعمل تاريخ الشراء للمشتريات وتاريخ الأداء للدفعات.')}</Text>
    {report.suppliers.length===0&&<Text style={styles.note}>{tr('ما كايناش مشتريات أو أداءات فهاد التصفية.')}</Text>}
    {report.suppliers.length>1&&report.suppliers.map(row=><View style={styles.choice} key={row.supplierName}>
      <Text style={styles.link}>{row.supplierName}</Text>
      <Text style={styles.text}>{tr(labels.receipt)} · {mad(row.receiptCentimes)}</Text>
      <Text style={styles.text}>{tr(labels.payable)} · {mad(row.payableCentimes)}</Text>
      <Text style={styles.text}>{tr(labels.linked)} · {mad(row.linkedPaymentCentimes)}</Text>
      {!!row.openingPaymentCentimes&&<Text style={styles.text}>{tr(labels.opening)} · {mad(row.openingPaymentCentimes)}</Text>}
      {!!row.unlinkedPaymentCentimes&&<Text style={styles.text}>{tr(labels.unlinked)} · {mad(row.unlinkedPaymentCentimes)}</Text>}
    </View>)}
    <View style={styles.row}>
      <Pressable testID="purchase-report-pdf" style={styles.choice} onPress={savePdf}><Text style={styles.link}>PDF</Text></Pressable>
      <Pressable testID="purchase-report-csv" style={styles.choice} onPress={saveCsv}><Text style={styles.link}>CSV</Text></Pressable>
    </View>
  </View>;
}

const styles=StyleSheet.create({
  panel:{backgroundColor:'#1B1B1B',borderColor:'#444',borderWidth:1,borderRadius:13,padding:14,marginTop:12,gap:9},
  heading:{color:'#D6AE55',fontSize:18,fontWeight:'800'},
  input:{backgroundColor:'#111',borderColor:'#555',borderWidth:1,borderRadius:9,padding:10,color:'#FFF',flexGrow:1},
  choice:{borderWidth:1,borderColor:'#555',borderRadius:8,padding:10,gap:5},
  row:{flexDirection:'row',flexWrap:'wrap',gap:8},
  text:{color:'#EEE'},
  note:{color:'#AAA'},
  link:{color:'#D6AE55',fontWeight:'700'},
});
