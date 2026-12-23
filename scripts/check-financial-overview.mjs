import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze,decode,sources} from '../src/domain/financialOverview.ts';

function row(values) {
  const out=[];
  for(const [col,v] of Object.entries(values)){
    const i=[...col].reduce((n,c)=>26*n+c.charCodeAt(0)-64,0);
    out[i-1]=v;
  }
  return out;
}
const date='2026-12-31';
const run=d=>analyze(d,date);
function data(){
  const d=Object.fromEntries(sources.map(([,s])=>[s,[]]));
  d['Danh mục hợp đồng']=[row({B:'HD',C:'A',D:'K',E:'Định kỳ',G:'2026-01-01',H:'2027-01-01',N:300,O:'Hằng quý',AA:'Đã ký',AC:'KH1',AD:'Thuế'})];
  d['Giao dịch ngân hàng']=[row({B:date,E:'Thu',F:'Thu hợp đồng',G:100,M:'key',R:'Hoạt động',T:'Đủ điều kiện',U:100})];
  d['Tiền thực nhận']=[row({B:date,C:'K',D:'HD',H:100,K:'key',S:'Hợp lệ'})];
  return d;
}
test('missing does not imply a zero balance',()=>{
  const r=run(Object.fromEntries(sources.map(([,s])=>[s,[]])));
  assert.equal(r.gap,null);
  assert.equal(r.current.count,0);
  assert.equal(r.coverage,null);
  assert.throws(()=>decode('Chi đột xuất',[]));
});
test('one bank receipt can have two allocations without double counting',()=>{
  const d=data();
  d['Tiền thực nhận']= [40,60].map(H=>row({B:date,C:'K',D:'HD',H,K:'key',S:'Hợp lệ'}));
  const r=run(d);
  assert.equal(r.net,100);
  assert.deepEqual(r.segments,[['Thuế',100]]);
  assert.deepEqual(r.clients,[['KH1',100]]);
});
test('excess allocations and duplicate bank references are quarantined',()=>{
  const d=data();
  for(const k of ['Giao dịch ngân hàng','Tiền thực nhận'])d[k].push(d[k][0]);
  const r=run(d);
  assert.equal(r.net,100);
  assert.deepEqual(r.segments,[['Chưa ghép',100]]);
  assert.equal(r.issues.length,2);
});
test('bank transfer to fund, actual spend, and personal advance',()=>{
  const d=data();
  d['Giao dịch ngân hàng'].push(row({B:date,M:'transfer',R:'Luân chuyển nội bộ',S:'Đã khớp quỹ'}));
  d['Nhật ký quỹ']=[row({B:date,K:'1',D:'Cấp quỹ',S:50,R:'Đủ điều kiện'}),row({B:date,K:'2',D:'Chi',L:'Tiền quỹ',S:-35,R:'Đủ điều kiện'}),row({B:date,K:'3',D:'Chi',L:'Ứng hộ cá nhân',R:'Đủ điều kiện',S:0})];
  d['Số dư tiền công ty']=[row({B:date,C:'TK',D:1000,E:1050,K:'VND'})];
  d['Chốt quỹ tháng']=[row({B:date,P:0,R:15})];
  const r=run(d);
  assert.equal(r.net,65);assert.equal(r.gap,0);
  assert.equal(analyze(d,'2026-12-20').closing,null);
});
test('quarterly fee and fixed cost; mixed costs disable ratio',()=>{
  const d=data();
  d['Chi phí cố định']=[row({B:date,D:'CP',J:200,AF:'Cố định'})];
  assert.equal(run(d).coverage,.5);
  assert.equal(run(d).renew,100);
  d['Chi đột xuất']=[row({I:date,D:'CP2',J:10,AF:'Hỗn hợp'})];
  assert.equal(run(d).coverage,null);
});
test('cash flow classifications and unverified lines',()=>{
  const d=data();
  d['Giao dịch ngân hàng'].push(row({B:date,M:'inv',G:50,E:'Chi',R:'Đầu tư',T:'Đủ điều kiện',U:-50}),row({B:date,M:'hold',U:20}));
  const r=run(d);
  assert.equal(r.net,50);assert.equal(r.issues.length,1);
});
test('single accounting month, balance gate, duplicate rejection',()=>{
  const d=data();
  const b=['2026-12-01','K',100,60,20,30,5,100,80,50,30,100,28,6,'Khớp'];
  d['BCTC tháng']=[b];
  assert.equal(run(d).reports[0].fcf,22);
  assert.equal(run(d).reports[0].ratio,2);
  b[11]=99;assert.equal(run(d).reports.length,0);
  b[11]=100;d['BCTC tháng'].push(b);assert.equal(run(d).reports.length,0);
});

test('incomplete recurring fees must not produce coverage',()=>{
  const d=data();
  d['Chi phí cố định']=[row({B:date,D:'CP',J:200,AF:'Cố định'})];
  d['Danh mục hợp đồng'][0][13]=null;
  assert.equal(run(d).coverage,null);
});
