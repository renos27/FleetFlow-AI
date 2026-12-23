// Only reads may be replayed after an ambiguous network failure.
export async function resilientFetch(url:string, init:RequestInit) {
  const method=(init.method ?? 'GET').toUpperCase();
  const retryable=method==='GET'||method==='HEAD'||(method==='POST'&&url==='/api/maps/search-place');
  for(let attempt=0;;attempt++){
    init.signal?.throwIfAborted();
    try{
      const response=await fetch(url,init);
      if(!retryable || attempt>=2 || ![502,503,504].includes(response.status) || response.headers.has('Retry-After')) return response;
      void response.body?.cancel().catch(()=>{});
    }catch(error){
      if(!retryable || attempt>=2 || init.signal?.aborted || !(error instanceof TypeError)) throw error;
    }
    await new Promise(resolve=>setTimeout(resolve,200*3**attempt+Math.random()*100));
  }
}
