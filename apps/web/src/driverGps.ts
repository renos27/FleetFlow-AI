export function trackDriver(
  tripId:string,
  report:(message:string)=>void,
  finish:(message:string)=>void,
){
  let closed=false, pending=false, token='', last=0, watch:number|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  const options={enableHighAccuracy:true,maximumAge:0,timeout:15000};
  const session=new AbortController();
  function stop(){
    closed=true;
    session.abort();
    if(watch!==undefined) navigator.geolocation.clearWatch(watch);
    clearInterval(timer);
    window.removeEventListener('pagehide',leave);
    if(token)void fetch('/api/tracking/session',{
      method:'DELETE',headers:{Authorization:'Bearer '+token},keepalive:true,
    }).catch(()=>{ /* GPS is already stopped locally, even when offline. */ });
    token='';
  }
  function end(message:string){if(!closed){stop();finish(message)}}
  function leave(){end('Đã dừng GPS khi rời trang.')}
  function fail(error:GeolocationPositionError){
    if(closed)return;
    if(error.code===1)end('Chưa có quyền GPS. Hãy cho phép vị trí trong trình duyệt rồi bật lại.');
    else report('Chưa lấy được GPS. Đang thử lại mỗi 15 giây.');
  }
  async function send(p:GeolocationPosition){
    if(closed||pending||Date.now()-last<9000)return;
    const {latitude,longitude,accuracy}=p.coords;
    const age=Date.now()-p.timestamp;
    if(!Number.isFinite(accuracy)||accuracy>200||age>120000||age< -30000){
      report('Đang chờ GPS mới với sai số tối đa 200 m.');
      return;
    }
    pending=true;
    const request=new AbortController();
    const cancel=()=>request.abort();
    session.signal.addEventListener('abort',cancel);
    const timeout=setTimeout(cancel,12000);
    try{
      if(!token){
        const res=await fetch('/api/trips/'+encodeURIComponent(tripId)+'/tracking-session',{
          method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:request.signal,
        });
        if(closed)return;
        if(!res.ok){end('Không mở được phiên GPS. Kiểm tra chuyến và bật lại.');return}
        const data=await res.json();
        if(closed)return;
        if(!data.token)throw Error();
        token=data.token;
      }
      const response=await fetch('/api/tracking/location',{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        signal:request.signal,
        body:JSON.stringify({latitude,longitude,accuracy:Math.max(.1,accuracy),observed_at:new Date(p.timestamp).toISOString()}),
      });
      if(closed)return;
      if(response.status===409){
        const info=await response.json();
        if(closed)return;
        if(info.detail?.includes('vị trí cũ')){report('Đang chờ bản ghi GPS mới hơn.');return}
      }
      if([401,403,404,409,410].includes(response.status)){
        end('GPS đã dừng. Chuyến đã đóng hoặc phiên GPS không còn hiệu lực.');return;
      }
      if(!response.ok)throw Error();
      last=Date.now();
      report('Đã gửi lúc '+new Date(last).toLocaleTimeString('vi-VN')+' · Sai số ±'+Math.ceil(accuracy)+' m');
    }catch{
      if(!closed){
        if(!token)end('Chưa kết nối được GPS. Kiểm tra mạng rồi bật lại.');
        else report('Chưa gửi được vị trí. Đang chờ lần định vị tiếp theo.');
      }
    }finally{
      clearTimeout(timeout);
      session.signal.removeEventListener('abort',cancel);
      pending=false;
    }
  }
  window.addEventListener('pagehide',leave);
  try{
    watch=navigator.geolocation.watchPosition(send,fail,options);
    timer=setInterval(()=>{if(!closed&&!pending)navigator.geolocation.getCurrentPosition(send,fail,options)},15000);
  }catch{end('Không thể mở GPS trên thiết bị này.')}
  return stop;
}
