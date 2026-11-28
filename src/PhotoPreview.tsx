import React,{useMemo,useRef,useState} from 'react';
import {Image,Modal,PanResponder,Pressable,SafeAreaView,StyleSheet,Text,View,type GestureResponderEvent} from 'react-native';
import {translate,type AppLanguage} from './i18n';
import {constrainPhotoZoom,INITIAL_PHOTO_ZOOM,MAX_PHOTO_ZOOM,movePhotoZoom,type ZoomPoint,type ZoomPosition,type ZoomSize} from './domain/photo-zoom';

type TouchFrame={count:number;point:ZoomPoint;distance:number};
function touchFrame(event:GestureResponderEvent):TouchFrame|undefined{
  const [a,b]=event.nativeEvent.touches;
  if(!a)return;
  if(!b)return {count:1,point:{x:a.locationX,y:a.locationY},distance:0};
  return {
    count:2,point:{x:(a.locationX+b.locationX)/2,y:(a.locationY+b.locationY)/2},
    distance:Math.hypot(a.pageX-b.pageX,a.pageY-b.pageY),
  };
}

export default function PhotoPreview({uri,language,onClose}:{uri:string;language:AppLanguage;onClose:()=>void}){
  const tr=(value:string)=>translate(language,value);
  const [position,setPosition]=useState(INITIAL_PHOTO_ZOOM);
  const latest=useRef(INITIAL_PHOTO_ZOOM);
  const viewport=useRef<ZoomSize>({width:0,height:0});
  const natural=useRef<ZoomSize|undefined>(undefined);
  const origin=useRef<(TouchFrame&{position:ZoomPosition})|undefined>(undefined);
  const apply=(next:ZoomPosition)=>{
    latest.current=constrainPhotoZoom(next,viewport.current,natural.current);
    setPosition(latest.current);
  };
  const responder=useMemo(()=>PanResponder.create({
    onStartShouldSetPanResponder:()=>true,
    onMoveShouldSetPanResponder:()=>true,
    onPanResponderGrant:event=>{
      const frame=touchFrame(event);
      origin.current=frame?{...frame,position:latest.current}:undefined;
    },
    onPanResponderMove:event=>{
      const next=touchFrame(event);
      if(!next)return;
      const start=origin.current;
      if(!start||start.count!==next.count||start.count===2&&start.distance<2){
        origin.current={...next,position:latest.current};
        return;
      }
      const box=viewport.current;
      const from={x:start.point.x-box.width/2,y:start.point.y-box.height/2};
      const to={x:next.point.x-box.width/2,y:next.point.y-box.height/2};
      const scale=start.count===2?start.position.scale*next.distance/start.distance:start.position.scale;
      apply(movePhotoZoom(start.position,scale,from,to,box,natural.current));
    },
    onPanResponderRelease:()=>{origin.current=undefined;},
    onPanResponderTerminate:()=>{origin.current=undefined;},
  }),[]);
  const step=(factor:number)=>apply(movePhotoZoom(latest.current,latest.current.scale*factor,{x:0,y:0},{x:0,y:0},viewport.current,natural.current));
  return <Modal visible animationType="fade" onRequestClose={onClose}>
    <SafeAreaView style={styles.page}>
      <View style={styles.top}><Pressable accessibilityRole="button" onPress={onClose} style={styles.control}>
        <Text style={styles.label}>{tr('سد التصويرة')}</Text>
      </Pressable></View>
      <View testID="hamza-photo-zoom" {...responder.panHandlers} style={styles.viewport} onLayout={({nativeEvent:{layout}})=>{
        viewport.current=layout;origin.current=undefined;apply(latest.current);
      }}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill,{transform:[{translateX:position.x},{translateY:position.y}]}]}>
          <Image source={{uri}} resizeMode="contain" style={[StyleSheet.absoluteFill,{width:'100%',height:'100%',transform:[{scale:position.scale}]}]}
            onLoad={({nativeEvent:{source}})=>{natural.current={width:source.width,height:source.height};apply(latest.current);}}/>
        </View>
      </View>
      <View style={styles.footer}>
        <Pressable accessibilityRole="button" accessibilityLabel={tr('صغّر التصويرة')} disabled={position.scale<=1} onPress={()=>step(1/1.5)} style={styles.control}><Text style={styles.label}>−</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={tr('ردّ التصويرة للحجم الأصلي')} onPress={()=>apply(INITIAL_PHOTO_ZOOM)} style={styles.control}><Text style={styles.label}>{Math.round(position.scale*100)}%</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={tr('كبّر التصويرة')} disabled={position.scale>=MAX_PHOTO_ZOOM} onPress={()=>step(1.5)} style={styles.control}><Text style={styles.label}>+</Text></Pressable>
      </View>
    </SafeAreaView>
  </Modal>;
}
const styles=StyleSheet.create({
  page:{flex:1,backgroundColor:'#080808'},
  top:{flexDirection:'row',justifyContent:'flex-end',padding:10},
  viewport:{flex:1,overflow:'hidden'},
  footer:{flexDirection:'row',justifyContent:'center',gap:12,padding:12},
  control:{minHeight:48,minWidth:48,paddingHorizontal:10,justifyContent:'center',alignItems:'center',backgroundColor:'#26221A',borderRadius:8},
  label:{color:'#F1DA9B',fontWeight:'700',fontSize:18},
});
