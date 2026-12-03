import React, {useEffect, useRef, useState} from 'react';
import {AppState, Linking, Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {CameraView, useCameraPermissions, type BarcodeSettings, type BarcodeScanningResult} from 'expo-camera';
import {getLayoutDirection, translate} from './i18n';

type Props={
  language:'AR'|'FR';
  onClose:()=>void;
  onScan:(barcode:BarcodeScanningResult)=>string|undefined;
};

const scannerSettings:BarcodeSettings={
  barcodeTypes:['ean13','ean8','upc_a','upc_e','code128','code39','code93','itf14','codabar','qr','datamatrix'],
};

export default function PosBarcodeScanner({language,onClose,onScan}:Props){
  const tr=(value:string)=>translate(language,value);
  const [permission,requestPermission,getPermission]=useCameraPermissions({get:false});
  const [permissionError,setPermissionError]=useState(false);
  const [requesting,setRequesting]=useState(false);
  const [scanError,setScanError]=useState<string>();
  const handled=useRef(false);

  useEffect(()=>{
    const refresh=()=>{getPermission().then(()=>setPermissionError(false),()=>setPermissionError(true));};
    refresh();
    const subscription=AppState.addEventListener('change',status=>{if(status==='active')refresh();});
    return ()=>subscription.remove();
  },[getPermission]);

  const allow=async()=>{
    setRequesting(true);
    try{
      if(permission?.canAskAgain===false)await Linking.openSettings();
      else await requestPermission();
      setPermissionError(false);
    }catch{
      setPermissionError(true);
    }finally{
      setRequesting(false);
    }
  };
  const scan=(result:BarcodeScanningResult)=>{
    if(handled.current)return;
    handled.current=true;
    const error=onScan(result);
    if(error)setScanError(error);
    else onClose();
  };
  const retry=()=>{
    handled.current=false;
    setScanError(undefined);
  };

  return <Modal onRequestClose={onClose} animationType="fade">
    <View style={[styles.page,{direction:getLayoutDirection(language)}]}>
      <View style={styles.header}>
        <Text style={styles.title}>{tr('مسح الباركود بالكاميرا')}</Text>
        <Pressable accessibilityRole="button" testID="pos-camera-close" onPress={onClose} style={styles.action}>
          <Text style={styles.actionText}>{tr('إغلاق')}</Text>
        </Pressable>
      </View>
      <View style={styles.body}>
        {permission?.granted?(scanError?
          <View style={styles.center}>
            <Text accessibilityRole="alert" style={styles.text}>{tr(scanError)}</Text>
            <Pressable accessibilityRole="button" testID="pos-camera-retry" onPress={retry} style={styles.action}>
              <Text style={styles.actionText}>{tr('عاود المسح')}</Text>
            </Pressable>
          </View>:
          <>
            <CameraView testID="pos-camera-preview" style={styles.camera} facing="back"
              barcodeScannerSettings={scannerSettings} onBarcodeScanned={scan} onMountError={()=>{
                handled.current=true;
                setScanError('تعذر تشغيل الكاميرا.');
              }}/>
            <Text style={styles.text}>{tr('وجّه الكاميرا للباركود ديال المنتج.')}</Text>
          </>):<View style={styles.center}>
          <Text style={styles.text}>{tr(permissionError?'تعذر تشغيل الكاميرا.':'الكاميرا كتحتاج الإذن باش تمسح الباركود.')}</Text>
          <Pressable accessibilityRole="button" testID="pos-camera-permission" disabled={requesting} onPress={allow} style={styles.action}>
            <Text style={styles.actionText}>{tr(permission?.canAskAgain===false?'فتح إعدادات الهاتف':'السماح باستعمال الكاميرا')}</Text>
          </Pressable>
        </View>}
      </View>
    </View>
  </Modal>;
}

const styles=StyleSheet.create({
  page:{flex:1,backgroundColor:'#151515',padding:20,paddingTop:42},
  header:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:12},
  title:{flex:1,color:'#fff',fontSize:19,fontWeight:'800'},
  body:{flex:1,justifyContent:'center',gap:14},
  camera:{height:'58%',overflow:'hidden',borderRadius:12},
  center:{alignItems:'center',gap:12},
  text:{color:'#fff',fontSize:15,textAlign:'center'},
  action:{paddingHorizontal:12,minHeight:44,justifyContent:'center'},
  actionText:{color:'#D6AE55',fontWeight:'800'},
});
