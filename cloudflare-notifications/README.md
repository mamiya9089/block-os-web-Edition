# block OS 1 Push Notifications (Cloudflare Workers)

This worker sends FCM Web Push notifications without Firebase Cloud Functions. Keep Firebase on Spark. Cloudflare Workers Free limits apply; this is not a guarantee of unlimited or permanently free service.

## Required Worker secrets / variables

Set these in Cloudflare Worker Settings:
- Secret `FIREBASE_SERVICE_ACCOUNT`: the full JSON service-account key for the Firebase project. Keep it server-side; never commit it or put it in index.html.
- Variable `FIREBASE_API_KEY`: Firebase Web API key.
- Variable `FIREBASE_PROJECT_ID`: `block-os-messenger`.
- Variable `FIREBASE_DATABASE_URL`: `https://block-os-messenger-default-rtdb.asia-southeast1.firebasedatabase.app`.
- Variable `APP_URL`: the public HTTPS URL of block OS 1 (for example your GitHub Pages URL).

The service account needs permission to send Firebase Cloud Messaging, access Firestore, and read the Realtime Database call records (for example Firebase Cloud Messaging API Admin, Cloud Datastore User, and appropriate Realtime Database access, subject to your project's IAM policy).

## Deploy
1. Create a Worker named `block-os-notifications`.
2. Upload `src/index.js` as the Worker code, or deploy with Wrangler from this folder.
3. Add the variables/secrets above.
4. Copy the Worker URL into the `BLOCKOS_NOTIFICATION_ENDPOINT` constant near the top of index.html (currently blank, so client requests are disabled until configured).
5. Deploy the updated site.

## Endpoints
POST / with Firebase ID token in Authorization: Bearer <token>. JSON body type is message, social-post, or call.
This worker validates the Firebase ID token through Identity Toolkit, then uses the service account to send FCM v1 messages and write users/{uid}/notifications records.

## Limitations
- Message and call pushes are sent from the foreground app when the sender creates the event; the receiving device can be closed.
- Social post pushes go to users whose users/{uid}.following array contains the poster UID.
- The current app source has no like/comment event implementation, so those notifications cannot be emitted yet.
- Missed-call push is sent after the caller's 45-second no-answer timeout; it is not sent for a caller-cancelled call.
- Browser/PWA notification delivery depends on OS permission, network, and platform support.
- Test in a second account/device after deploying. This source has not been deployed or live-tested.
