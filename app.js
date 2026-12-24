import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, collection, addDoc, onSnapshot, query, orderBy, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
let customers = [], pending = null, current = null, stopCustomers = null;
const stopTransactions = new Map();

const money = n => Number(n || 0).toLocaleString("ar-EG",{minimumFractionDigits:2,maximumFractionDigits:2}) + " ج.م";
const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const userCustomers = () => collection(db,"users",auth.currentUser.uid,"customers");
const txRef = id => collection(db,"users",auth.currentUser.uid,"customers",id,"transactions");
const balance = c => (c.transactions || []).reduce((s,t)=>s+(t.type==="debt"?Number(t.amount):-Number(t.amount)),0);

function setAuthStatus(message,error=false){ $("authStatus").textContent=message; $("authStatus").style.color=error?"#b04435":""; }

$("loginBtn").onclick = async () => {
  const email = $("emailInput").value.trim().toLowerCase();
  const password = $("passwordInput").value;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setAuthStatus("اكتب البريد الإلكتروني بشكل صحيح.",true);return;}
  if(!password){setAuthStatus("اكتب كلمة المرور.",true);return;}
  $("loginBtn").disabled=true; setAuthStatus("جاري تسجيل الدخول...");
  try { await signInWithEmailAndPassword(auth,email,password); setAuthStatus("تم تسجيل الدخول بنجاح."); }
  catch(e){
    const msgs={"auth/invalid-credential":"البريد الإلكتروني أو كلمة المرور غير صحيحة.","auth/user-not-found":"لا يوجد حساب بهذا البريد الإلكتروني.","auth/wrong-password":"كلمة المرور غير صحيحة.","auth/invalid-email":"صيغة البريد الإلكتروني غير صحيحة.","auth/too-many-requests":"محاولات كثيرة. انتظر قليلًا ثم حاول.","auth/network-request-failed":"تحقق من اتصال الإنترنت."};
    setAuthStatus(msgs[e.code] || ("تعذر تسجيل الدخول: "+(e.code||e.message)),true);
  } finally {$("loginBtn").disabled=false;}
};
$("passwordInput").addEventListener("keydown",e=>{if(e.key==="Enter")$("loginBtn").click();});
$("signOutBtn").onclick=()=>signOut(auth);

onAuthStateChanged(auth,user=>{
  if(stopCustomers){stopCustomers();stopCustomers=null;}
  stopTransactions.forEach(fn=>fn()); stopTransactions.clear(); customers=[]; current=null; pending=null;
  $("loginPanel").classList.toggle("hidden",!!user); $("appArea").classList.toggle("hidden",!user);
  if(!user){$("emailInput").value="";$("passwordInput").value="";$("authStatus").textContent="";render();return;}
  $("signedInAs").textContent="الحساب: "+(user.email||"");
  stopCustomers=onSnapshot(query(userCustomers(),orderBy("createdAt","desc")),snap=>{
    const incoming=snap.docs.map(d=>({id:d.id,...d.data(),transactions:[]}));
    const old=new Map(customers.map(c=>[c.id,c.transactions||[]]));
    customers=incoming.map(c=>({...c,transactions:old.get(c.id)||[]}));
    incoming.forEach(c=>{
      if(stopTransactions.has(c.id))return;
      const unsub=onSnapshot(query(txRef(c.id),orderBy("createdAt","asc")),ts=>{
        const found=customers.find(x=>x.id===c.id);
        if(found){found.transactions=ts.docs.map(t=>({id:t.id,...t.data(),date:t.data().createdAt?.toDate?.()?.toISOString()||new Date().toISOString()}));render();if(current?.id===c.id)showStatement(found);}
      },err=>console.error(err));
      stopTransactions.set(c.id,unsub);
    });
    [...stopTransactions.keys()].forEach(id=>{if(!incoming.some(c=>c.id===id)){stopTransactions.get(id)();stopTransactions.delete(id);}});
    render();
  },err=>setAuthStatus("مشكلة في قراءة البيانات: "+err.message,true));
});

function render(){
  const total=customers.reduce((s,c)=>s+Math.max(0,balance(c)),0);
  $("totalDebt").textContent=money(total); $("customerCount").textContent=customers.length;
  $("customers").innerHTML=""; $("voiceCustomer").innerHTML='<option value="">اختار الزبون</option>';
  customers.forEach(c=>{
    const opt=document.createElement("option");opt.value=c.id;opt.textContent=c.name;$("voiceCustomer").append(opt);
    if(!c.name?.toLowerCase().includes($("search").value.trim().toLowerCase()))return;
    const d=document.createElement("div");d.className="customer";
    d.innerHTML=`<div><strong>${esc(c.name)}</strong><small>${c.phone?esc(c.phone):"بدون رقم هاتف"}</small><div class="actions"><button data-view="${c.id}">كشف الحساب</button><button class="secondary" data-debt="${c.id}">مديونية</button><button class="secondary" data-pay="${c.id}">سداد</button></div></div><div class="balance ${balance(c)>0?"positive":"zero"}">${money(balance(c))}</div>`;
    $("customers").append(d);
  });
}
$("addCustomer").onclick=async()=>{
  const name=$("newName").value.trim();if(!name){alert("اكتب اسم الزبون");return;}
  $("addCustomer").disabled=true;
  try{await addDoc(userCustomers(),{name,phone:$("newPhone").value.trim(),createdAt:serverTimestamp()});$("newName").value="";$("newPhone").value="";}
  catch(e){alert("تعذر إضافة الزبون: "+e.message);}finally{$("addCustomer").disabled=false;}
};
$("search").oninput=render;
async function addTransaction(id,type,amount,source="manual"){await addDoc(txRef(id),{type,amount:Number(amount),source,createdAt:serverTimestamp()});}
$("customers").onclick=async e=>{
  const b=e.target.closest("button");if(!b)return;
  const id=b.dataset.view||b.dataset.debt||b.dataset.pay;const c=customers.find(x=>x.id===id);if(!c)return;
  if(b.dataset.view){showStatement(c);return;}
  const debt=!!b.dataset.debt;let amount=prompt(debt?"قيمة المديونية بالجنيه":"المبلغ المدفوع بالجنيه");if(amount===null)return;
  amount=Number(amount.replace(",","."));if(!(amount>0)){alert("اكتب مبلغ صحيح");return;}
  try{await addTransaction(id,debt?"debt":"payment",amount);}catch(err){alert("تعذر حفظ العملية: "+err.message);}
};
function showStatement(c){
  current=c;$("statement").classList.remove("hidden");$("statementTitle").textContent="كشف حساب: "+c.name;
  $("statementBody").innerHTML=`<p>الرصيد الحالي: <b>${money(balance(c))}</b></p>`+(c.transactions||[]).map(t=>`<div class="tx"><div>${t.type==="debt"?"مديونية":"سداد"}<br><small>${new Date(t.date).toLocaleString("ar-EG")}</small></div><b>${money(t.amount)}</b></div>`).join("");
  $("statement").scrollIntoView({behavior:"smooth"});
}
$("printBtn").onclick=()=>window.print();
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
$("micBtn").onclick=()=>{
  if(!Speech){$("voiceStatus").textContent="التسجيل الصوتي غير مدعوم هنا. افتح التطبيق في Google Chrome على أندرويد.";return;}
  if(!$("voiceCustomer").value){$("voiceStatus").textContent="اختار الزبون الأول.";return;}
  const rec=new Speech();rec.lang="ar-EG";rec.interimResults=false;rec.maxAlternatives=1;$("voiceStatus").textContent="بسمعك... اتكلم دلوقتي";
  rec.onresult=e=>{
    const said=e.results[0][0].transcript;const nums=said.match(/[0-9٠-٩۰-۹]+(?:[.,٫][0-9٠-٩۰-۹]+)?/g)||[];
    const amount=nums.length?Number(nums[0].replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g,d=>"۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(",",".").replace("٫",".")):NaN;
    const type=/دفع|سدد|سداد|حوّل|حول/.test(said)?"payment":"debt";
    if(!(amount>0)){$("voiceStatus").textContent="لم أتعرف على المبلغ. جرّب مرة أخرى واذكر المبلغ بوضوح.";return;}
    pending={id:$("voiceCustomer").value,amount,type,said};const c=customers.find(x=>x.id===pending.id);
    $("reviewText").textContent=`سمعت: «${said}» — ${type==="debt"?"مديونية":"سداد"} ${money(amount)} للزبون ${c.name}. هل تؤكد؟`;
    $("review").classList.remove("hidden");$("voiceStatus").textContent="راجع العملية قبل الحفظ.";
  };
  rec.onerror=()=>$("voiceStatus").textContent="حصلت مشكلة في التسجيل. تأكد من إذن الميكروفون والإنترنت.";
  rec.start();
};
$("confirmTx").onclick=async()=>{if(!pending)return;try{await addTransaction(pending.id,pending.type,pending.amount,"voice");pending=null;$("review").classList.add("hidden");$("voiceStatus").textContent="تم حفظ العملية في حسابك السحابي.";}catch(e){alert("تعذر حفظ العملية: "+e.message);}};
$("cancelTx").onclick=()=>{pending=null;$("review").classList.add("hidden");};
if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js").catch(()=>{});
