import {useState} from 'react';
import {getSheetsAccessToken} from '../lib/firebase.ts';
import {analyze,decode,sources,type Data,type Row} from '../domain/financialOverview.ts';

type Links=Record<'department'|'accounting'|'shared_fund',{url:string}>;
type Props={links:Links; date:string; available:number|null; low:number|null};
const fmt=(n:number|null)=>n===null?'—':Math.round(n).toLocaleString('vi-VN')+' đ';
const pct=(n:number|null)=>n===null?'—':(100*n).toLocaleString('vi-VN',{maximumFractionDigits:1})+'%';

async function read(links:Links){
  const token=getSheetsAccessToken();
  if(!token)throw Error('Kết nối lại Google Sheets bằng tài khoản có quyền xem cả ba tệp.');
  const data:Data={};
  await Promise.all((['department','accounting','shared_fund'] as const).map(async source=>{
    const id=links[source]?.url?.match(/\/spreadsheets\/d\/([\w-]+)/)?.[1];
    if(!id)throw Error('Kiểm tra ba liên kết Google Sheets trong Quản trị.');
    const tabs=sources.filter(s=>s[0]===source);
    const url=new URL('https://sheets.googleapis.com/v4/spreadsheets/'+id+'/values:batchGet');
    url.searchParams.set('valueRenderOption','UNFORMATTED_VALUE');
    url.searchParams.set('dateTimeRenderOption','SERIAL_NUMBER');
    for(const [,name,last] of tabs)url.searchParams.append('ranges',"'"+name+"'!A:"+last);
    const res=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'});
    if(!res.ok)throw Error('Không đọc được '+tabs[0][1]+' và các tab cùng tệp. Kiểm tra quyền xem và tên tab ('+res.status+').');
    const body=await res.json() as {valueRanges:{values?:Row[]}[]};
    tabs.forEach(([,name],i)=>{data[name]=decode(name,body.valueRanges[i]?.values||[])});
  }));
  return data;
}

function Breakdown({title,rows}:{title:string;rows:[string,number][]}){
  const max=Math.max(1,...rows.map(r=>Math.abs(r[1])));
  return <section className="min-w-0 rounded-xl border border-slate-200 p-4">
    <h3 className="mb-3 font-semibold">{title}</h3>
    {!rows.length&&<p>Chưa có dữ liệu</p>}
    {rows.map(([label,v])=><div key={label} className="mb-3">
      <div className="flex justify-between gap-2"><span>{label}</span><strong>{fmt(v)}</strong></div>
      <div className="mt-1 h-1.5 rounded bg-slate-100"><div className="h-full rounded" style={{width:Math.abs(v)/max*100+'%',background:v<0?'#b44530':'#167aae'}}/></div>
    </div>)}
  </section>
}

export function FinancialOverview({links,date,available,low}:Props){
  const [result,setResult]=useState<ReturnType<typeof analyze>|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function refresh(){
    setBusy(true);setError('');setResult(null);
    try{setResult(analyze(await read(links),date))}
    catch(e){setError(e instanceof Error?e.message:'Lỗi kết nối nguồn')}
    finally{setBusy(false)}
  }
  const r=result;
  const cur=r?.current;
  const peak=Math.max(1,...(r?.series||[]).flatMap(x=>[x.inflow,x.outflow]));
  const alerts=r?.issues.map(([s,n])=>s+' ('+n+')')||[];
  const monthly=r?.series.slice(2,5);
  const avg=monthly?.every(m=>m.count>0)?monthly.reduce((a,b)=>a+b.opsOut,0)/3:0;
  const top=r?.clients.filter(([id])=>id!=='Chưa rõ mã').slice(0,5)||[];
  const total=r?.segments.reduce((a,b)=>a+b[1],0)||0;
  const prior=r?.series[4];
  let acc=r?.opening??0;
  const steps=r?.bridge.map(([label,v])=>{const start=acc;acc+=v;return {label,start,end:acc,v}})||[];
  const bars=[{label:'Đầu kỳ',start:0,end:r?.opening??0,v:r?.opening??0},...steps,{label:'Tính đến ngày chốt',start:0,end:acc,v:acc}];
  const min=Math.min(0,...bars.map(b=>b.end)),max=Math.max(1,...bars.map(b=>b.end));
  return <section className="my-4 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-700 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-base font-semibold text-[#232B78]">Điều hành tháng {date.slice(5,7)}/{date.slice(0,4)} · Toàn KNA</h2>
      <p>Đọc riêng ba tệp bằng quyền Google của bạn. Số liệu thu chi đến {date.split('-').reverse().join('/')}. Công nợ theo sổ hiện tại.</p></div>
      <button type="button" disabled={busy} onClick={refresh} className="rounded-lg bg-[#232B78] px-4 py-2 font-medium text-white">{busy?'Đang đối chiếu…':r?'Cập nhật lại':'Đọc 3 nguồn'}</button>
    </div>
    {error&&<p role="alert" className="mt-3 text-red-700">{error}</p>}
    {r&&cur&&<>
      <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {[['Khả dụng A1',available],['Thực thu',cur.count?cur.inflow:null],['Thực chi',cur.count?cur.outflow:null],['Dòng tiền ròng',cur.count?r.net:null],['Nợ quá hạn',r.overdue],['Đáy 13 tuần',low]].map(([label,value],i)=>
          <div key={String(label)} className={'rounded-xl p-3 '+(i===3?'bg-[#232B78] text-white':'bg-slate-50')}>
            <p>{label}</p><strong className="mt-2 block text-sm tabular-nums">{fmt(value as number|null)}</strong>
            {i>=1&&i<=3&&<svg viewBox="0 0 110 26" className="mt-2 w-full" aria-label="Xu hướng 6 tháng, khoảng trống là kỳ thiếu dữ liệu">
              {r.series.map((m,j)=>{const n=i===1?m.inflow:i===2?m.outflow:m.inflow-m.outflow;
                return m.count?<rect key={m.key} x={j*18} y={13-Math.max(0,n)/peak*12} width="13" height={Math.max(.6,Math.abs(n)/peak*12)} fill={n<0?'#ed986b':'#22b8cf'}><title>{m.key} · {fmt(n)}</title></rect>:null})}
            </svg>}
          </div>)}
      </div>
      <p className="my-3">A1 và dự báo lấy từ sổ Finance Hub. Dấu — biểu thị thiếu dữ liệu. Chỉ tính giao dịch ngoài đã xác minh.</p>
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 p-4"><h3 className="font-semibold">Biến động tiền ngân hàng và quỹ</h3>
          {r.opening===null?<><p className="my-3">Thiếu số dư đầu kỳ ngân hàng hoặc quỹ.</p><Breakdown title="Biến động ròng theo nhóm" rows={r.bridge}/></>:<>
          <div className="mt-3 flex gap-1">{bars.map((b,i)=><div key={b.label} className="flex-1 text-center">
            <div className="relative h-28 bg-slate-50"><div className="absolute inset-x-1 rounded-sm" style={{bottom:(Math.min(b.start,b.end)-min)*100/(max-min)+'%',height:Math.abs(b.v)*100/(max-min)+'%',background:i===0||i===bars.length-1?'#232B78':b.v<0?'#cb563c':'#1596c4'}}/></div>
            <p className="mt-2">{b.label}</p><b className="break-all">{fmt(b.v)}</b></div>)}</div>
          <p className="mt-3">Số cuối sổ {fmt(r.closing)} · Lệch {fmt(r.gap)}</p></>}
        </section>
        <section className="rounded-xl border border-slate-200 p-4"><h3 className="mb-3 font-semibold">Thu và chi 6 tháng · Đơn vị VND</h3>
          {r.series.map(m=><div key={m.key} className="mb-2 flex items-center gap-3"><span>{m.key}</span>
            {m.count?<><div className="flex-1"><div className="mb-1 h-2 bg-cyan-600" style={{width:m.inflow/peak*100+'%'}}/><div className="h-2 bg-orange-500" style={{width:m.outflow/peak*100+'%'}}/></div>
            <span>Thu {fmt(m.inflow)}<br/>Chi {fmt(m.outflow)}</span></>:<span>—</span>}</div>)}
          {r.closed&&prior?.count&&cur.count?<p>Chênh lệch ròng so với cả tháng trước {fmt(r.net-prior.inflow+prior.outflow)}</p>:null}
        </section>
        <Breakdown title="Thu hợp đồng theo dịch vụ · trước hoàn tiền" rows={r.segments}/>
        <Breakdown title="Dự toán chi theo đơn vị" rows={r.centers}/>
      </div>
      <div className="my-3 rounded-xl bg-slate-50 p-4 leading-6">
        <h3 className="font-semibold">Khả năng trang trải</h3>
        <p>Phí định kỳ quy tháng đủ thông tin {fmt(r.mrr||null)} · Định phí dự toán {fmt(r.fixed||null)} · Bao phủ {pct(r.coverage)}</p>
        <p>Thời gian duy trì theo chi hoạt động 3 tháng trước {available!==null&&avg>0&&!alerts.length?(available/avg).toFixed(1)+' tháng':'—'} · Tỷ lệ nợ quá hạn {pct(r.ar&&r.overdue!==null?r.overdue/r.ar:null)} · Top 5 khách hàng đã ghép / tổng thu hợp đồng {pct(total?top.reduce((a,b)=>a+b[1],0)/total:null)}</p>
        <details><summary className="cursor-pointer">Khách hàng trọng yếu theo mã</summary>{top.map(([id,v])=><p key={id}>{id} · {fmt(v)}</p>)}</details>
      </div>
      <h3 className="font-semibold">Việc cần xử lý</h3>
      {!cur.count&&<p>Kiểm tra sao kê và nhật ký quỹ trước khi kết luận về dòng tiền.</p>}
      {r.renew>0&&<p>Xác nhận gia hạn trong 90 ngày tới · {fmt(r.renew)}/tháng chưa được xác nhận.</p>}
      {r.coverage!==null&&r.coverage<1&&<p>Rà soát phần định phí chưa được phí định kỳ bao phủ · {fmt(r.fixed-r.mrr)}.</p>}
      {alerts.map(a=><p key={a} className="text-amber-800">{a}</p>)}
      <h3 className="mb-1 mt-4 font-semibold">Báo cáo kế toán cả tháng · theo pháp nhân</h3>
      {!r.reports.length&&<p>Chưa có báo cáo đủ điều kiện. Kiểm tra tab BCTC tháng trong tệp kế toán.</p>}
      {r.reports.map(b=><div className="my-2 rounded-lg bg-slate-50 p-3 leading-6" key={b.name}><b>{b.name}</b>
        <p>Doanh thu {fmt(b.sales)} · Lãi gộp {fmt(b.gross)} · Lãi sau thuế {fmt(b.profit)} · Biên ròng {pct(b.sales>0?b.profit/b.sales:null)} · Dòng tiền tự do {fmt(b.fcf)}</p>
        <p>Tổng tài sản {fmt(b.assets)} · Vốn chủ {fmt(b.equity)} · Thanh toán hiện hành {b.ratio?.toFixed(2)??'—'} · Bao phủ lãi vay {b.interest?.toFixed(2)??'—'}</p></div>)}
    </>}
  </section>
}