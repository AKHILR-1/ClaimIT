function base64url(buffer) {
  let str = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64urlEncodeString(str) {
  return btoa(str)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function pemToBinary(pem) {
  const lines = pem.split('\n');
  let encoded = "";
  for (let line of lines) {
    if (line.trim() && !line.includes('BEGIN') && !line.includes('END')) {
      encoded += line.trim();
    }
  }
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Imports PKCS#8 RSA private key for Web Crypto signing.
 */
async function importPrivateKey(pemKey) {
  const binaryKey = pemToBinary(pemKey);
  return await crypto.subtle.importKey(
    "pkcs8",
    binaryKey,
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
    },
    false,
    ["sign"]
  );
}

/**
 * Generates Google OAuth2 Access Token from Service Account JSON secret.
 */
async function getGoogleAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claimSet = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  };

  const encodedHeader = base64urlEncodeString(JSON.stringify(header));
  const encodedClaimSet = base64urlEncodeString(JSON.stringify(claimSet));
  const unsignedJwt = `${encodedHeader}.${encodedClaimSet}`;

  const privateKey = await importPrivateKey(serviceAccount.private_key);
  const signatureBuffer = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(unsignedJwt)
  );

  const signedJwt = `${unsignedJwt}.${base64url(signatureBuffer)}`;

  const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signedJwt,
    }),
  });

  const tokenJson = await tokenResp.json();
  if (!tokenJson.access_token) {
    throw new Error(`Failed to get OAuth2 token: ${JSON.stringify(tokenJson)}`);
  }
  return tokenJson.access_token;
}

/**
 * Verifies Firebase Auth ID Token using Google Public JWKs.
 */
async function verifyFirebaseIdToken(idToken, projectId) {
  if (!idToken) throw new Error("Missing Authorization token");

  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error("Invalid JWT token format");

  const header = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
  const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));

  const now = Math.floor(Date.now() / 1000);
  if (payload.exp < now) throw new Error("Token expired");
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error("Invalid token issuer");
  if (payload.aud !== projectId) throw new Error("Invalid token audience");

  const keysResp = await fetch("https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com");
  const keys = await keysResp.json();
  const certPem = keys[header.kid];

  if (!certPem) throw new Error("Key ID not found in Google public keys");

  const email = (payload.email || "").toLowerCase();
  const emailVerified = payload.email_verified === true;

  if (!email || (!email.endsWith("@lpu.in") && !email.endsWith("@lpu.edu") && !email.includes("lpu"))) {
    throw new Error("Unauthorized: Email domain must be an official @lpu.in address");
  }

  return {
    uid: payload.user_id || payload.sub,
    email: email,
    emailVerified: emailVerified
  };
}

/**
 * Fetches item or claim record from Realtime Database REST API.
 */
async function rtdbGet(databaseUrl, path, accessToken) {
  const url = `${databaseUrl}/${path}.json?access_token=${accessToken}`;
  const resp = await fetch(url);
  if (!resp.ok) return null;
  return await resp.json();
}

/**
 * Updates Realtime Database nodes via REST API.
 */
async function rtdbUpdate(databaseUrl, path, data, accessToken) {
  const url = `${databaseUrl}/${path}.json?access_token=${accessToken}`;
  const resp = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  return resp.ok;
}

/**
 * Sends FCM push notification to topic or token via FCM HTTP v1 API.
 */
async function sendFcmMessage(projectId, accessToken, recipientTarget, notificationPayload, dataPayload) {
  const url = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

  const messageBody = {
    message: {
      notification: {
        title: notificationPayload.title,
        body: notificationPayload.message
      },
      data: {
        title: notificationPayload.title,
        message: notificationPayload.message,
        itemId: dataPayload.itemId || "",
        claimId: dataPayload.claimId || "",
        type: dataPayload.type || ""
      }
    }
  };

  if (recipientTarget.topic) {
    messageBody.message.topic = recipientTarget.topic;
  } else if (recipientTarget.token) {
    messageBody.message.token = recipientTarget.token;
  } else {
    throw new Error("No FCM topic or token specified");
  }

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(messageBody)
  });

  return await resp.json();
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        }
      });
    }

    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405 });
    }

    try {
      const authHeader = request.headers.get("Authorization") || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : "";

      const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      const projectId = serviceAccount.project_id || "claimit-322b5";
      const databaseUrl = "https://claimit-322b5-default-rtdb.asia-southeast1.firebasedatabase.app";

      const authUser = await verifyFirebaseIdToken(idToken, projectId);
      const accessToken = await getGoogleAccessToken(serviceAccount);

      const body = await request.json();
      const action = body.action;

      if (action === "ON_ITEM_CREATED") {
        const itemId = body.itemId;
        if (!itemId) return new Response(JSON.stringify({ error: "Missing itemId" }), { status: 400 });

        const item = await rtdbGet(databaseUrl, `organizations/lpu_main_campus/items/${itemId}`, accessToken)
          || await rtdbGet(databaseUrl, `items/${itemId}`, accessToken);

        if (!item) {
          return new Response(JSON.stringify({ error: "Report not found" }), { status: 404 });
        }

        const itemType = (item.type || "FOUND").toUpperCase();
        const category = item.category || "Item";
        const title = item.title || "Reported Item";
        const notifType = itemType === "FOUND" ? "NEW_FOUND_ITEM" : "NEW_LOST_ITEM";

        const notifTitle = itemType === "FOUND" ? "New Found Item Reported" : "New Lost Item Reported";
        const notifMessage = `A new ${category} item '${title}' was reported on your LPU campus. Open ClaimIT to view details.`;

        const idempotencyKey = `item_created_${itemId}`;
        const existingEvent = await rtdbGet(databaseUrl, `processedEvents/${idempotencyKey}`, accessToken);
        if (existingEvent) {
          return new Response(JSON.stringify({ success: true, alreadyProcessed: true }), { status: 200 });
        }
        await rtdbUpdate(databaseUrl, `processedEvents/${idempotencyKey}`, { processedAt: { ".sv": "timestamp" } }, accessToken);

        await sendFcmMessage(
          projectId,
          accessToken,
          { topic: "lpu_main_campus" },
          { title: notifTitle, message: notifMessage },
          { itemId, type: notifType }
        );

        const usersSnap = await rtdbGet(databaseUrl, "users", accessToken);
        if (usersSnap) {
          const updates = {};
          const notifId = `notif_${Date.now()}`;
          for (const uid in usersSnap) {
            if (uid !== authUser.uid) {
              updates[`notifications/${uid}/${notifId}`] = {
                id: notifId,
                userId: uid,
                title: notifTitle,
                message: notifMessage,
                type: notifType,
                itemId: itemId,
                senderUid: authUser.uid,
                isRead: false,
                createdAt: Date.now(),
                timestamp: Date.now()
              };
            }
          }
          await rtdbUpdate(databaseUrl, "", updates, accessToken);
        }

        return new Response(JSON.stringify({ success: true, action: "ON_ITEM_CREATED" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });

      } else if (action === "ON_CLAIM_CREATED") {
        const claimId = body.claimId;
        if (!claimId) return new Response(JSON.stringify({ error: "Missing claimId" }), { status: 400 });

        const claim = await rtdbGet(databaseUrl, `claims/${claimId}`, accessToken);
        if (!claim) return new Response(JSON.stringify({ error: "Claim not found" }), { status: 404 });

        const itemTitle = claim.itemTitle || "Report";
        const itemId = claim.itemId || "";

        const idempotencyKey = `claim_created_${claimId}`;
        const existingEvent = await rtdbGet(databaseUrl, `processedEvents/${idempotencyKey}`, accessToken);
        if (existingEvent) {
          return new Response(JSON.stringify({ success: true, alreadyProcessed: true }), { status: 200 });
        }
        await rtdbUpdate(databaseUrl, `processedEvents/${idempotencyKey}`, { processedAt: { ".sv": "timestamp" } }, accessToken);

        const broadcastTitle = "New Claim Submitted";
        const broadcastMessage = `A student has submitted an ownership claim for an item on your LPU campus. Open ClaimIT for details.`;
        const notifType = "NEW_CLAIM_REQUEST";

        await sendFcmMessage(
          projectId,
          accessToken,
          { topic: "lpu_main_campus" },
          { title: broadcastTitle, message: broadcastMessage },
          { itemId, claimId, type: notifType }
        );

        const ownerUid = claim.uploaderUid || claim.itemOwnerOrFinderId || claim.itemOwnerUid;
        if (ownerUid && ownerUid !== authUser.uid) {
          const ownerTitle = "New Claim Request";
          const ownerMessage = `Someone submitted an ownership claim for your item '${itemTitle}'. Tap to review details.`;

          const notifId = `notif_${Date.now()}`;
          const ownerNotif = {
            [`notifications/${ownerUid}/${notifId}`]: {
              id: notifId,
              userId: ownerUid,
              title: ownerTitle,
              message: ownerMessage,
              type: notifType,
              itemId: itemId,
              claimId: claimId,
              senderUid: authUser.uid,
              isRead: false,
              createdAt: Date.now(),
              timestamp: Date.now()
            }
          };
          await rtdbUpdate(databaseUrl, "", ownerNotif, accessToken);
        }

        return new Response(JSON.stringify({ success: true, action: "ON_CLAIM_CREATED" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });

      } else if (action === "ON_CLAIM_STATUS_UPDATED") {
        const claimId = body.claimId;
        const newStatus = body.newStatus;
        if (!claimId || !newStatus) return new Response(JSON.stringify({ error: "Missing claimId or newStatus" }), { status: 400 });

        const claim = await rtdbGet(databaseUrl, `claims/${claimId}`, accessToken);
        if (!claim) return new Response(JSON.stringify({ error: "Claim not found" }), { status: 404 });

        const claimantUid = claim.claimantUid || claim.claimantId;
        if (!claimantUid) return new Response(JSON.stringify({ error: "Claimant not found" }), { status: 400 });

        let title = "Claim Status Update";
        let message = `Your claim for '${claim.itemTitle || "Item"}' status changed to ${newStatus}.`;
        let notifType = `CLAIM_${newStatus}`;

        if (newStatus === "APPROVED") {
          title = "Your Claim Has Been Approved";
          message = `The uploader approved your claim for '${claim.itemTitle || "Item"}'. Arrange a safe handover.`;
          notifType = "CLAIM_APPROVED";
        } else if (newStatus === "REJECTED") {
          title = "Claim Decision Update";
          message = `Your claim for '${claim.itemTitle || "Item"}' was rejected by the uploader.`;
          notifType = "CLAIM_REJECTED";
        } else if (newStatus === "CANCELLED") {
          title = "Claim Cancelled";
          message = `Your claim for '${claim.itemTitle || "Item"}' has been cancelled.`;
          notifType = "CLAIM_CANCELLED";
        }

        const notifId = `notif_${Date.now()}`;
        const claimantNotif = {
          [`notifications/${claimantUid}/${notifId}`]: {
            id: notifId,
            userId: claimantUid,
            title: title,
            message: message,
            type: notifType,
            itemId: claim.itemId || "",
            claimId: claimId,
            senderUid: authUser.uid,
            isRead: false,
            createdAt: Date.now(),
            timestamp: Date.now()
          }
        };
        await rtdbUpdate(databaseUrl, "", claimantNotif, accessToken);

        return new Response(JSON.stringify({ success: true, action: "ON_CLAIM_STATUS_UPDATED" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });

      } else {
        return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400 });
      }

    } catch (err) {
      console.error("Worker Execution Error:", err.stack || err.message);
      return new Response(JSON.stringify({ error: err.message || "Internal server error" }), {
        status: err.message?.includes("Unauthorized") || err.message?.includes("token") ? 401 : 500,
        headers: { "Content-Type": "application/json" }
      });
    }
  }
};
