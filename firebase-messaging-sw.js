importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");
firebase.initializeApp({
  apiKey:"AIzaSyANiC2CP994nWODtqz-eO20ObJeTtFmcAU",
  authDomain:"block-os-messenger.firebaseapp.com",
  databaseURL:"https://block-os-messenger-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId:"block-os-messenger",
  storageBucket:"block-os-messenger.firebasestorage.app",
  messagingSenderId:"122676933969",
  appId:"1:122676933969:web:472ae80caec60d62628f70"
});
const messaging=firebase.messaging();
messaging.onBackgroundMessage(payload=>{
  const n=payload.notification||{},d=payload.data||{};
  self.registration.showNotification(n.title||"block OS 1",{
    body:n.body||"新しい通知があります",
    icon:"./icon-192.png",badge:"./icon-192.png",
    data:{url:d.url||"./",app:d.app||"block-os-1"}
  });
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const url=event.notification.data?.url||"./";
  event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
    for(const client of list){if("focus" in client)return client.focus();}
    return clients.openWindow(url);
  }));
});