// One-based sheet letters are converted only here. Keep keys scoped to each source.
export type Row = (number|string|null)[];
export type Data = Record<string, Row[]>;
export const sources = [
  ['department','Danh mục hợp đồng','AV','Mã hợp đồng'],
  ['department','Tiền thực nhận','Z','Ngày thực nhận'],
  ['accounting','Giao dịch ngân hàng','V','Ngày tiền vào/ra'],
  ['accounting','Số dư tiền công ty','AC','Kỳ báo cáo'],
  ['accounting','Chi phí cố định','AF','Kỳ báo cáo'],
  ['accounting','Chi đột xuất','AG','Ngày đề nghị'],
  ['shared_fund','Nhật ký quỹ','U','Ngày tiền vào/ra'],
  ['shared_fund','Chốt quỹ tháng','AA','Tháng'],
  ['accounting','BCTC tháng','P','Tháng (ngày đầu tháng)'],
] as const;
export function decode(tab:string, rows:Row[]):Row[] {
  const spec=sources.find(s=>s[1]===tab);
  const start=tab==='BCTC tháng'?0:6;
  if(!spec || rows[start]?.[start?1:0]!==spec[3]) throw Error('Sai tiêu đề • '+tab);
  const checks:Record<string,Record<string,string>>={
    'Danh mục hợp đồng':{AC:'Mã khách hàng',AD:'Nhóm dịch vụ',AU:'Dịch vụ chi tiết',AV:'Trạng thái gia hạn (định kỳ)'},
    'Tiền thực nhận':{K:'Khóa sao kê gốc',S:'Kiểm tra dòng phân bổ'},
    'Giao dịch ngân hàng':{R:'Bản chất CFO áp dụng',U:'Dòng tiền ngoài đã xác minh (ròng)'},
    'Nhật ký quỹ':{S:'Biến động tiền quỹ (VND)'},
    'BCTC tháng':{O:'Kiểm tra • tự động'},
    'Chi phí cố định':{AF:'Tính chất áp dụng • tự động'},
    'Chi đột xuất':{AF:'Tính chất áp dụng • tự động'},
    'Số dư tiền công ty':{D:'Số dư đầu kỳ (VND)',E:'Số dư cuối kỳ (VND)'},
    'Chốt quỹ tháng':{P:'Tiền đầu theo sổ',R:'Tiền cuối theo sổ'}
  };
  for(const [col,label] of Object.entries(checks[tab])) if(str(rows[start],col)!==label) throw Error('Kiểm tra '+tab+' • '+col);
  return rows.slice(start+1);
}
function index(col:string){return [...col].reduce((a,b)=>a*26+b.charCodeAt(0)-64,0)-1}
function str(row:Row,col:string){return String(row[index(col)]??'').trim()}
function num(row:Row,col:string){const v=row[index(col)];return typeof v==='number'&&Number.isFinite(v)?v:null}
function day(row:Row,col:string){
  const n=num(row,col);
  if(n!==null && n>0 && n<100000)return new Date(Math.floor(n-25569)*86400000).toISOString().slice(0,10);
  const s=str(row,col);return /^\d{4}-\d\d-\d\d$/.test(s)?s:s.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/,'$3-$2-$1');
}
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
const add=(m:Map<string,number>,key:string,n:number)=>m.set(key,(m.get(key)||0)+n);
const ranked=(m:Map<string,number>)=>[...m].sort((a,b)=>b[1]-a[1]);
export function analyze(d:Data,cut:string){
  const month=cut.slice(0,7);
  const now=new Date(month+'-01T00:00:00Z');
  const months=Array.from({length:6},(_,i)=>new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+i-5,1)).toISOString().slice(0,7));
  const series=months.map(key=>({key,inflow:0,outflow:0,opsOut:0,count:0}));
  const current=series[5];
  const issues=new Map<string,number>();
  const warn=(msg:string)=>add(issues,msg,1);
  const bridge=new Map<string,number>(),segments=new Map<string,number>(),clients=new Map<string,number>();
  const centers=new Map<string,number>();
  const contracts=new Map<string,Row|null>();
  const contractKey=(r:Row,a:string,b:string)=>JSON.stringify([str(r,a),str(r,b)]);
  let incompleteFees=false;
  let mrr=0,renew=0,fixed=0,unclassified=0,overdue=0,ar=0,knownAr=0;
  for(const r of d['Danh mục hợp đồng']){
    if(!str(r,'B'))continue;
    const k=contractKey(r,'D','B');
    if(contracts.has(k)){contracts.set(k,null);warn('Trùng hợp đồng');continue}
    contracts.set(k,r);
    if(!str(r,'AC'))warn('Thiếu mã khách hàng');
    if(!str(r,'AD'))warn('Thiếu nhóm dịch vụ');
    if(num(r,'AL')!==null && num(r,'AM')!==null){knownAr++;ar+=num(r,'AL')!;overdue+=num(r,'AM')!}
    if(!/định kỳ|thường xuyên/i.test(str(r,'E')))continue;
    const start=day(r,'G'),end=day(r,'H');
    if(!start||!end){incompleteFees=true;warn('Kiểm tra ngày hiệu lực hoặc hết hạn');continue}
    if(start>cut||end<cut||!['Đã ký','Đang thực hiện','Đang hiệu lực'].includes(str(r,'AA')))continue;
    const cycle=str(r,'O').toLowerCase();
    const divisor=/6 tháng|nửa năm/.test(cycle)?6:/quý/.test(cycle)?3:/năm/.test(cycle)?12:/tháng/.test(cycle)?1:0;
    if(!divisor||num(r,'N')===null){incompleteFees=true;warn('Thiếu chu kỳ hoặc phí');continue}
    const fee=num(r,'N')!/divisor;
    mrr+=fee;
    if(Date.parse(end)-Date.parse(cut)<=90*86400000 && str(r,'AV')!=='Đã xác nhận gia hạn')renew+=fee;
  }
  for(const tab of ['Chi phí cố định','Chi đột xuất']){
    for(const r of d[tab]){
      if(!str(r,'D')||day(r,tab==='Chi phí cố định'?'B':'I').slice(0,7)!==month)continue;
      const cost=num(r,'V')??num(r,'J');
      if(cost===null){unclassified++;warn('Thiếu dự toán chi');continue}
      const type=str(r,'AF');
      if(type==='Cố định')fixed+=cost;
      if(!type||['Hỗn hợp','Chưa phân loại'].includes(type))unclassified++;
      add(centers,str(r,tab==='Chi phí cố định'?'S':'AG')||'Chưa phân bổ',cost);
    }
  }
  const bank=new Map<string,number>();
  function post(date:string,n:number,group:string){
    const pt=series.find(p=>p.key===date.slice(0,7));
    if(!pt||date>cut)return;
    pt.count++;
    pt.inflow+=Math.max(0,n);pt.outflow+=Math.max(0,-n);
    if(group==='Hoạt động')pt.opsOut+=Math.max(0,-n);
    if(pt===current)add(bridge,group,n)
  }
  const seen=new Set<string>();
  for(const r of d['Giao dịch ngân hàng']){
    const date=day(r,'B'),key=str(r,'M'),group=str(r,'R'),n=num(r,'U');
    if(!date||date>cut||date.slice(0,7)<months[0])continue;
    if(!key||seen.has(key)){warn('Thiếu hoặc trùng khóa sao kê');continue}
    seen.add(key);
    if(group==='Luân chuyển nội bộ'&&['Đã khớp nội bộ','Đã khớp quỹ'].includes(str(r,'S')))continue;
    if(str(r,'T')!=='Đủ điều kiện'||n===null||!['Hoạt động','Đầu tư','Tài trợ'].includes(group)||!n||Math.abs(n)!==num(r,'G')||str(r,'E')!==(n>0?'Thu':'Chi')){
      warn('Rà soát sao kê chưa xác minh');continue
    }
    post(date,n,group);
    if(date.startsWith(month)&&n>0&&str(r,'F')==='Thu hợp đồng')bank.set(key,n);
  }
  const fundIds=new Set<string>();
  for(const r of d['Nhật ký quỹ']){
    const date=day(r,'B'),id=str(r,'K');
    if(!date||date>cut||date.slice(0,7)<months[0])continue;
    if(!id||fundIds.has(id)||str(r,'R')!=='Đủ điều kiện'){warn('Kiểm tra ID hoặc chứng từ quỹ');continue}
    fundIds.add(id);
    // Advances affect company cash only on bank reimbursement.
    if(!['Chi','Hoàn chi'].includes(str(r,'D'))||str(r,'L')!=='Tiền quỹ')continue;
    const n=num(r,'S');
    if(n===null){warn('Thiếu biến động quỹ');continue}
    post(date,n,'Hoạt động');
  }
  const allocations=new Map<string,Row[]>();
  for(const r of d['Tiền thực nhận']){
    if(!day(r,'B').startsWith(month)||day(r,'B')>cut)continue;
    const key=str(r,'K');
    if(!bank.has(key)||str(r,'S')!=='Hợp lệ'||(num(r,'H')??0)<=0){warn('Kiểm tra phân bổ thu');continue}
    if(!allocations.has(key))allocations.set(key,[]);
    allocations.get(key)!.push(r);
  }
  for(const [key,cash] of bank){
    const rows=allocations.get(key)||[];
    const total=sum(rows.map(r=>num(r,'H')!));
    if(total>cash){warn('Phân bổ vượt sao kê');add(segments,'Chưa ghép',cash);continue}
    if(total<cash){warn('Thu chưa phân bổ đủ');add(segments,'Chưa ghép',cash-total)}
    for(const r of rows){
      const h=contracts.get(contractKey(r,'C','D')),amount=num(r,'H')!;
      if(!h)warn('Thiếu liên kết hợp đồng');
      add(segments,h&&str(h,'AD')||'Chưa ghép',amount);
      add(clients,h&&str(h,'AC')||'Chưa rõ mã',amount);
    }
  }
  const balance=d['Số dư tiền công ty'].filter(r=>day(r,'B').startsWith(month)&&str(r,'C'));
  const fund=d['Chốt quỹ tháng'].filter(r=>day(r,'B').startsWith(month));
  const complete=new Set(balance.map(r=>str(r,'C'))).size===balance.length&&balance.length>0&&fund.length===1&&balance.every(r=>num(r,'D')!==null&&num(r,'E')!==null&&['','VND'].includes(str(r,'K')))&&num(fund[0],'P')!==null&&num(fund[0],'R')!==null;
  const opening=complete?sum(balance.map(r=>num(r,'D')!))+num(fund[0],'P')!:null;
  const closed=cut===new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,0)).toISOString().slice(0,10);
  const closing=closed&&complete?sum(balance.map(r=>num(r,'E')!))+num(fund[0],'R')!:null;
  const net=current.inflow-current.outflow;
  const gap=closing!==null&&opening!==null?closing-opening-net:null;
  if(gap!==null&&gap!==0)warn('Lệch số dư cuối kỳ');
  if(unclassified)warn('Cần tách chi phí hỗn hợp hoặc chưa phân loại');
  const statements=d['BCTC tháng'].filter(r=>day(r,'A').startsWith(month)&&str(r,'B'));
  const reports=statements.filter(r=>{
    const ok=day(r,'A').endsWith('-01')&&str(r,'O')==='Khớp'&&'CDEFGHIJKLMN'.split('').every(c=>num(r,c)!==null)&&
      num(r,'H')!+num(r,'I')! ===num(r,'J')!+num(r,'K')!+num(r,'L')!&&num(r,'N')!>=0&&
      statements.filter(s=>str(s,'B')===str(r,'B')).length===1;
    if(!ok)warn('Kiểm tra BCTC tháng');
    return ok;
  }).map(r=>({name:str(r,'B'),sales:num(r,'C')!,profit:num(r,'E')!,gross:num(r,'C')!-num(r,'D')!,
    fcf:num(r,'M')!-num(r,'N')!,ratio:num(r,'J')!>0?num(r,'H')!/num(r,'J')!:null,
    interest:num(r,'G')!>0?num(r,'F')!/num(r,'G')!:null,assets:num(r,'H')!+num(r,'I')!,equity:num(r,'L')!}));
  return {closed,series,current,net,opening,closing,gap,bridge:ranked(bridge),segments:ranked(segments),clients:ranked(clients),
    centers:ranked(centers),issues:ranked(issues),reports,mrr,renew,fixed,coverage:fixed&&!unclassified&&!incompleteFees&&contracts.size?mrr/fixed:null,
    overdue:knownAr?overdue:null,ar,contracts:contracts.size};
}