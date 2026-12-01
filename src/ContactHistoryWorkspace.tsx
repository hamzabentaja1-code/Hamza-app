import React,{useState} from 'react';
import {Alert,Modal,Platform,Pressable,SafeAreaView,ScrollView,StatusBar,StyleSheet,Text,TextInput,View} from 'react-native';
import {createContactInteraction,filterContactInteractions,type ContactInteraction,type ContactInteractionKind,type ContactType} from './domain/contact-history';
import {getLayoutDirection,translate} from './i18n';

type Props={
  language:'AR'|'FR';
  contact:{id:number;name:string;type:ContactType};
  entries:ContactInteraction[];
  onAdd:(entry:ContactInteraction)=>void;
  onComplete:(id:number)=>void;
  onClose:()=>void;
};

const labels:Record<ContactInteractionKind,string>={call:'مكالمة',message:'رسالة',meeting:'اجتماع',note:'ملاحظة'};

export default function ContactHistoryWorkspace({language,contact,entries,onAdd,onComplete,onClose}:Props){
  const tr=(value:string)=>translate(language,value);
  const [kind,setKind]=useState<ContactInteractionKind>('note');
  const [summary,setSummary]=useState('');
  const [followUpDate,setFollowUpDate]=useState('');
  const history=filterContactInteractions(entries,contact.type,contact.id);
  const add=()=>{
    try{
      const id=entries.reduce((next,item)=>Math.max(next,item.id+1),Date.now());
      onAdd(createContactInteraction({contactType:contact.type,contactId:contact.id,contactName:contact.name,kind,summary,followUpDate},id));
      setSummary('');
      setFollowUpDate('');
    }catch(error){
      Alert.alert(tr('معلومات غير صالحة'),tr(error instanceof Error?error.message:'راجع المعلومات.'));
    }
  };
  return <Modal visible onRequestClose={onClose}>
    <SafeAreaView style={[style.frame,{direction:getLayoutDirection(language)}]}>
      <View style={style.bar}>
        <Text style={style.title}>{tr('سجل التواصل')} · {contact.name}</Text>
        <Pressable testID="contact-history-close" accessibilityRole="button" style={style.action} onPress={onClose}>
          <Text style={style.actionText}>{tr('إغلاق')}</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={style.content} keyboardShouldPersistTaps="handled">
        <View style={style.row}>{(Object.keys(labels) as ContactInteractionKind[]).map(value=>
          <Pressable key={value} accessibilityRole="button" accessibilityState={{selected:kind===value}}
            style={[style.action,kind===value&&style.selected]} onPress={()=>setKind(value)}>
            <Text style={style.actionText}>{tr(labels[value])}</Text>
          </Pressable>
        )}</View>
        <TextInput testID="contact-history-summary" placeholder={tr('ملخص التواصل')} placeholderTextColor="#a8a8a8"
          value={summary} onChangeText={setSummary} style={style.input} multiline maxLength={1000}/>
        <TextInput testID="contact-history-date" placeholder={tr('تاريخ المتابعة (اختياري) YYYY-MM-DD')} placeholderTextColor="#a8a8a8"
          value={followUpDate} onChangeText={setFollowUpDate} style={style.input}/>
        <Pressable testID="contact-history-save" accessibilityRole="button" style={[style.action,style.selected]} onPress={add}>
          <Text style={style.actionText}>{tr('حفظ الملاحظة')}</Text>
        </Pressable>
        {history.map(item=><View key={item.id} style={style.card}>
          <Text style={style.title}>{tr(labels[item.kind])}</Text>
          <Text style={style.text}>{item.summary}</Text>
          <Text style={style.caption}>{new Date(item.createdAt).toLocaleString(language==='AR'?'ar-MA':'fr-MA')}</Text>
          {item.followUpDate&&<Text style={style.caption}>{tr('تاريخ المتابعة')} · {item.followUpDate}</Text>}
          {item.followUpDate&&(item.completedAt?<Text style={style.text}>{tr('المتابعة تمت')}</Text>:
            <Pressable testID="contact-history-complete" accessibilityRole="button" onPress={()=>onComplete(item.id)} style={style.action}>
              <Text style={style.actionText}>{tr('تمت المتابعة')}</Text>
            </Pressable>)}
        </View>)}
        {!history.length&&<Text style={style.caption}>{tr('مازال ما كاين حتى سجل تواصل.')}</Text>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

const style=StyleSheet.create({
  frame:{flex:1,backgroundColor:'#151515',paddingTop:Platform.OS==='android'?(StatusBar.currentHeight??0):0},
  bar:{minHeight:80,paddingHorizontal:16,paddingTop:12,paddingBottom:8,flexDirection:'row',alignItems:'center',gap:10,justifyContent:'space-between'},
  content:{padding:16,gap:10},
  title:{color:'#fff',fontWeight:'700',fontSize:16,flexShrink:1},
  row:{flexDirection:'row',flexWrap:'wrap',gap:6},
  input:{minHeight:44,borderWidth:1,borderColor:'#515151',borderRadius:8,padding:10,color:'#fff',textAlign:'auto'},
  action:{minHeight:44,borderWidth:1,borderColor:'#6e5936',borderRadius:8,paddingHorizontal:10,paddingVertical:8,justifyContent:'center'},
  selected:{backgroundColor:'#362c1a',borderColor:'#D6AE55'},
  actionText:{color:'#F1D294',fontWeight:'700'},
  text:{color:'#fff'},
  caption:{color:'#bdbdbd',fontSize:13},
  card:{backgroundColor:'#222',borderRadius:8,padding:12,gap:6},
});
