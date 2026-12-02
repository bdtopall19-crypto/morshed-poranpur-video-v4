import './style.css';
import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { getFirestore, collection, addDoc, query, orderBy, onSnapshot, serverTimestamp, doc, setDoc, getDoc, updateDoc, where } from 'firebase/firestore';
import { firebaseConfig, cloudinaryConfig } from './firebase-config.js';

const $ = (id) => document.getElementById(id);
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
let currentUser = null, localStream = null, peer = null, activeCallId = null, unsubscribeCall = null;
const servers = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };

function msg(id, text, bad=false) { $(id).textContent = text; $(id).classList.toggle('error', bad); }
function show(id, yes=true) { $(id).classList.toggle('hidden', !yes); }
function checkConfig() {
  if (firebaseConfig.apiKey.startsWith('PASTE_') || firebaseConfig.messagingSenderId.startsWith('PASTE_') || firebaseConfig.appId.startsWith('PASTE_')) {
    msg('authMsg', 'প্রথমে src/firebase-config.js ফাইলে Firebase API key, Sender ID ও App ID বসান।', true);
    return false;
  }
  return true;
}
$('loginBtn').onclick = async () => {
  if (!checkConfig()) return;
  try { await signInWithEmailAndPassword(auth, $('email').value.trim(), $('password').value); }
  catch(e) { msg('authMsg', friendly(e), true); }
};
$('signupBtn').onclick = async () => {
  if (!checkConfig()) return;
  try { await createUserWithEmailAndPassword(auth, $('email').value.trim(), $('password').value); }
  catch(e) { msg('authMsg', friendly(e), true); }
};
$('logoutBtn').onclick = () => signOut(auth);
function friendly(e) {
  const map = {'auth/operation-not-allowed':'Firebase Console-এ Authentication > Sign-in method থেকে Email/Password চালু করুন.','auth/invalid-credential':'ইমেইল বা পাসওয়ার্ড সঠিক নয়।','auth/email-already-in-use':'এই ইমেইলে অ্যাকাউন্ট আছে। লগইন করুন।','auth/weak-password':'কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড দিন।'};
  return map[e.code] || e.message || 'কাজটি সম্পন্ন হয়নি।';
}
onAuthStateChanged(auth, user => {
  currentUser = user;
  show('authPanel', !user); show('appPanel', !!user); show('logoutBtn', !!user);
  if (user) {
    openPage('homePanel');
    $('userEmail').textContent = user.email || 'ব্যবহারকারী';
    $('myUid').textContent = user.uid;
    loadFeed(); listenIncomingCalls();
  } else {
    if (unsubscribeCall) unsubscribeCall();
    endLocalCall(false);
  }
});

$('copyUidBtn').onclick = async () => { await navigator.clipboard.writeText(currentUser.uid); msg('callStatus','আপনার UID কপি হয়েছে।'); };

$('uploadBtn').onclick = async () => {
  const file = $('videoFile').files[0];
  if (!file) return msg('uploadMsg','আগে একটি ভিডিও নির্বাচন করুন।',true);
  if (!cloudinaryConfig.cloudName || !cloudinaryConfig.uploadPreset) return msg('uploadMsg','Cloudinary সেটিংস পূরণ করুন।',true);
  if (!file.type.startsWith('video/')) return msg('uploadMsg','শুধু ভিডিও ফাইল দিন।',true);
  const btn = $('uploadBtn'); btn.disabled = true; msg('uploadMsg','ভিডিও আপলোড হচ্ছে…');
  try {
    const form = new FormData(); form.append('file', file); form.append('upload_preset', cloudinaryConfig.uploadPreset);
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudinaryConfig.cloudName}/video/upload`, { method:'POST', body:form });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || 'Cloudinary upload failed');
    await addDoc(collection(db,'videos'), { url:data.secure_url, publicId:data.public_id, caption:$('caption').value.trim(), ownerUid:currentUser.uid, ownerEmail:currentUser.email || '', createdAt:serverTimestamp() });
    msg('uploadMsg','ভিডিও আপলোড ও Firestore-এ সংরক্ষণ হয়েছে।'); $('videoFile').value=''; $('caption').value='';
  } catch(e) { msg('uploadMsg',e.message,true); }
  finally { btn.disabled = false; }
};

let feedUnsub;
function loadFeed() {
  if (feedUnsub) feedUnsub();
  const q = query(collection(db,'videos'), orderBy('createdAt','desc'));
  feedUnsub = onSnapshot(q, snap => {
    $('feed').innerHTML = '';
    if (snap.empty) { $('feed').innerHTML = '<p class="feed-empty">এখনো কোনো ভিডিও নেই। ＋ বাটনে চাপ দিয়ে প্রথম ভিডিও আপলোড করুন।</p>'; return; }
    snap.forEach(d => {
      const v = d.data(), card = document.createElement('article'); card.className='videoCard';
      const video = document.createElement('video'); video.src=v.url; video.controls=false; video.playsInline=true; video.loop=true; video.muted=true; video.preload='metadata';
      video.addEventListener('click', () => { video.muted=false; if(video.paused) video.play().catch(()=>{}); else video.pause(); });
      const shade=document.createElement('div'); shade.className='video-overlay';
      const meta=document.createElement('div'); meta.className='video-meta';
      const creator=document.createElement('div'); creator.className='creator'; creator.textContent='@'+(v.ownerEmail ? v.ownerEmail.split('@')[0] : 'ব্যবহারকারী');
      const caption=document.createElement('p'); caption.className='caption'; caption.textContent=v.caption || 'মোরশেদ পরানপুর ভিডিওতে নতুন ভিডিও'; meta.append(creator,caption);
      const actions=document.createElement('div'); actions.className='video-actions';
      const makeAction=(symbol,label,handler,extra='')=>{const b=document.createElement('button');b.className='action-btn '+extra;b.innerHTML='<span>'+symbol+'</span><small>'+label+'</small>';b.onclick=handler;actions.append(b);return b;};
      let liked=false; const like=makeAction('♡','Like',()=>{liked=!liked;like.classList.toggle('liked',liked);like.querySelector('span').textContent=liked?'♥':'♡';like.querySelector('small').textContent=liked?'Liked':'Like';});
      makeAction('▢','Comment',()=>{const text=prompt('আপনার মন্তব্য লিখুন:');if(text && text.trim()) alert('মন্তব্যটি এখনো শুধু এই ডিভাইসে লেখা হয়েছে। স্থায়ী কমেন্ট সুবিধা পরবর্তী আপডেটে যুক্ত হবে।');});
      makeAction('▣','Save',e=>{const saved=card.dataset.saved==='yes';card.dataset.saved=saved?'no':'yes';e.currentTarget.querySelector('span').textContent=saved?'▣':'▣';e.currentTarget.querySelector('small').textContent=saved?'Save':'Saved';});
      makeAction('➤','Share',async()=>{try{if(navigator.share) await navigator.share({title:'মোরশেদ পরানপুর ভিডিও',text:v.caption||'ভিডিও দেখুন',url:v.url});else {await navigator.clipboard.writeText(v.url);alert('ভিডিও লিংক কপি হয়েছে।');}}catch{}});
      card.append(video,shade,meta,actions); $('feed').append(card);
    });
    // Play only the video currently visible in the vertical feed.
    if (window.feedObserver) window.feedObserver.disconnect();
    window.feedObserver = new IntersectionObserver(entries=>entries.forEach(entry=>{const v=entry.target.querySelector('video');if(!v)return;if(entry.isIntersecting && entry.intersectionRatio>.65){document.querySelectorAll('.videoCard video').forEach(other=>{if(other!==v)other.pause()});v.play().catch(()=>{});}else v.pause();}),{threshold:[.2,.65,.9]});
    document.querySelectorAll('.videoCard').forEach(card=>window.feedObserver.observe(card));
  }, e => { $('feed').textContent='ভিডিও লোড হয়নি: '+e.message; });
}


// Bottom navigation and top feed tabs
const pages=['homePanel','friendsPanel','toolsPanel','inboxPanel','profilePanel'];
function openPage(id){pages.forEach(pid=>show(pid,pid===id));document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===id));}
document.querySelectorAll('.nav-item,.nav-upload').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
$('friendsCallBtn').onclick=()=>openPage('toolsPanel');
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));b.classList.add('active');}));

// WebRTC one-to-one voice/video calling. Firestore is used only for call signaling.
async function makePeer(videoEnabled) {
  peer = new RTCPeerConnection(servers);
  peer.onicecandidate = async event => {
    if (event.candidate && activeCallId) {
      const side = await getDoc(doc(db,'calls',activeCallId));
      const isCaller = side.data()?.callerUid === currentUser.uid;
      await addDoc(collection(db,'calls',activeCallId,isCaller?'callerCandidates':'receiverCandidates'), event.candidate.toJSON());
    }
  };
  peer.ontrack = event => {
    const stream = event.streams[0];
    $('remoteVideo').srcObject = stream;
    $('remoteAudio').srcObject = stream;
  };
  localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:videoEnabled });
  localStream.getTracks().forEach(t => peer.addTrack(t,localStream));
  $('localVideo').srcObject = localStream;
  show('hangupBtn',true);
}
async function startCall(videoEnabled) {
  try {
    if (!currentUser) return;
    const peerUid = $('peerUid').value.trim();
    if (!peerUid || peerUid === currentUser.uid) return msg('callStatus','বন্ধুর সঠিক UID লিখুন।',true);
    if (!navigator.mediaDevices?.getUserMedia) return msg('callStatus','কলের জন্য HTTPS ওয়েবসাইট বা APK ব্যবহার করুন।',true);
    await makePeer(videoEnabled);
    const callRef = doc(collection(db,'calls')); activeCallId = callRef.id;
    const offer = await peer.createOffer(); await peer.setLocalDescription(offer);
    await setDoc(callRef,{ callerUid:currentUser.uid, receiverUid:peerUid, type:videoEnabled?'video':'voice', offer:{type:offer.type,sdp:offer.sdp}, status:'ringing', createdAt:serverTimestamp() });
    msg('callStatus', videoEnabled?'ভিডিও কল করা হচ্ছে…':'ভয়েস কল করা হচ্ছে…');
    const callDoc = await getDoc(callRef);
    const answerCandidates = collection(db,'calls',activeCallId,'receiverCandidates');
    const stop = onSnapshot(callRef, async s => {
      const data=s.data(); if (!data) return;
      if (data.answer && !peer.currentRemoteDescription) await peer.setRemoteDescription(new RTCSessionDescription(data.answer));
      if (data.status==='ended') { endLocalCall(false); msg('callStatus','কল শেষ হয়েছে।'); stop(); }
    });
    onSnapshot(answerCandidates, snap => snap.docChanges().forEach(c => { if(c.type==='added') peer?.addIceCandidate(new RTCIceCandidate(c.doc.data())).catch(()=>{}); }));
  } catch(e) { msg('callStatus','কল শুরু হয়নি: '+e.message,true); endLocalCall(false); }
}
$('voiceCallBtn').onclick = () => startCall(false);
$('videoCallBtn').onclick = () => startCall(true);

let incomingCall = null;
function listenIncomingCalls() {
  const q = query(collection(db,'calls'), where('receiverUid','==',currentUser.uid), where('status','==','ringing'));
  onSnapshot(q, snap => {
    const item = snap.docs[0];
    if (item) {
      incomingCall = item; show('answerBtn',true);
      msg('callStatus',`ইনকামিং ${item.data().type==='video'?'ভিডিও':'ভয়েস'} কল: ${item.data().callerUid}`);
    }
  }, e => msg('callStatus','কল সিগন্যাল সমস্যা: '+e.message,true));
}
$('answerBtn').onclick = async () => {
  if (!incomingCall) return;
  try {
    activeCallId=incomingCall.id;
    const callData=incomingCall.data();
    await makePeer(callData.type==='video');
    const offer=callData.offer;
    await peer.setRemoteDescription(new RTCSessionDescription(offer));
    const answer=await peer.createAnswer(); await peer.setLocalDescription(answer);
    await updateDoc(doc(db,'calls',activeCallId),{answer:{type:answer.type,sdp:answer.sdp},status:'active'});
    const callerCandidates=collection(db,'calls',activeCallId,'callerCandidates');
    onSnapshot(callerCandidates,snap=>snap.docChanges().forEach(c=>{if(c.type==='added') peer?.addIceCandidate(new RTCIceCandidate(c.doc.data())).catch(()=>{});}));
    show('answerBtn',false); msg('callStatus','কল সংযুক্ত হয়েছে।');
  } catch(e) { msg('callStatus','কল ধরা যায়নি: '+e.message,true); endLocalCall(false); }
};
$('hangupBtn').onclick = async () => {
  if (activeCallId) { try { await updateDoc(doc(db,'calls',activeCallId),{status:'ended'}); } catch{} }
  endLocalCall(true); msg('callStatus','কল শেষ হয়েছে।');
};
function endLocalCall(clearId=true) {
  if (localStream) localStream.getTracks().forEach(t=>t.stop());
  if (peer) peer.close();
  localStream=null; peer=null; $('localVideo').srcObject=null; $('remoteVideo').srcObject=null; $('remoteAudio').srcObject=null;
  show('hangupBtn',false); show('answerBtn',false);
  if (clearId) activeCallId=null;
}
