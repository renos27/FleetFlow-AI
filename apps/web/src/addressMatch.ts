const normalize=(s:string)=>s.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d').replace(/\s+/g,' ');
export function houseNumber(text:string){
  return normalize(text).match(/^(?:so\s+)?(\d+[a-z]?(?:\/\d+[a-z]?)*)(?=[,\s]|$)/)?.[1];
}
export function streetQuery(text:string){
  const match=text.trim().replace(/\s+/g,' ').match(/^(?:s[ốo]\s+)?\d+[a-z]?(?:\/\d+[a-z]?)*[,\s]+(?:(?:đường|duong|đ\.)\s*)?(.+?)(?:[,\s]+(?:phường|phuong|p\.)\s*.+?)?[,\s]+(?:thành phố|thanh pho|tp\.?)\s*([^,]+?)(?:[,\s]+(?:tỉnh|tinh)\s+.+|,.*)?$/iu);
  return match ? [match[1].trim(),match[2].trim()] as const : null;
}
export function sameStreet(query:string,label:string){
  const parts=streetQuery(query);
  if(!parts)return true;
  const address=normalize(label).replace(/^(?:so )?\d+[a-z]?(?:\/\d+[a-z]?)*[,\s]+/,'');
  const street=address.split(',')[0].replace(/^duong /,'');
  return street===normalize(parts[0]) && address.includes(normalize(parts[1]));
}
export function needsPin(query:string,label:string){
  const house=houseNumber(query);
  return !!house && (house!==houseNumber(label)||!sameStreet(query,label));
}
