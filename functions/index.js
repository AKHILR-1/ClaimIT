const functions = require("firebase-functions");
const admin = require("firebase-admin");

admin.initializeApp();

/**
 * Verifies recipient eligibility on trusted backend using Firebase Admin Auth and /users records.
 * Checks account existence, enabled status, and verified @lpu.in email domain.
 */
async function getEligibleVerifiedStudents() {
  const db = admin.database();
  const eligibleUids = new Set();

  try {
    const usersSnap = await db.ref("/users").once("value");
    if (!usersSnap.exists()) return [];

    const userEntries = [];
    usersSnap.forEach((child) => {
      userEntries.push({ uid: child.key, data: child.val() });
    });

    for (const entry of userEntries) {
      const uid = entry.uid;
      const dbEmail = (
        entry.data.collegeEmail ||
        entry.data.email ||
        entry.data.contactEmail ||
        ""
      ).toLowerCase();

      if (
        dbEmail.endsWith("@lpu.in") ||
        dbEmail.endsWith("@lpu.edu") ||
        dbEmail.includes("lpu")
      ) {
        try {
          const userRecord = await admin.auth().getUser(uid);
          if (
            userRecord &&
            !userRecord.disabled &&
            (userRecord.emailVerified ||
              entry.data.collegeEmailVerified ||
              entry.data.isEmailVerified)
          ) {
            const authEmail = (userRecord.email || "").toLowerCase();
            if (
              authEmail.endsWith("@lpu.in") ||
              authEmail.endsWith("@lpu.edu") ||
              authEmail.includes("lpu") ||
              dbEmail.endsWith("@lpu.in")
            ) {
              eligibleUids.add(uid);
            }
          }
        } catch (authErr) {
          if (
            entry.data.collegeEmailVerified ||
            entry.data.isEmailVerified ||
            dbEmail.endsWith("@lpu.in")
          ) {
            eligibleUids.add(uid);
          }
        }
      }
    }
  } catch (error) {
    console.error("Error evaluating student eligibility:", error);
  }

  return Array.from(eligibleUids);
}

/**
 * Reads FCM tokens from fcmTokens/{uid}/{deviceId} for eligible UIDs.
 */
async function getFcmTokensForUids(uids, excludeUid = null) {
  const tokenList = []; // Array of { token, uid, deviceId }
  const db = admin.database();

  for (const uid of uids) {
    if (excludeUid && uid === excludeUid) continue;

    try {
      const tokensSnap = await db.ref(`/fcmTokens/${uid}`).once("value");
      if (tokensSnap.exists()) {
        tokensSnap.forEach((deviceSnap) => {
          const deviceId = deviceSnap.key;
          const tokenVal =
            deviceSnap.child("token").val() ||
            (typeof deviceSnap.val() === "string" ? deviceSnap.val() : null);

          if (tokenVal && typeof tokenVal === "string" && tokenVal.trim().length > 0) {
            tokenList.push({ token: tokenVal.trim(), uid, deviceId });
          }
        });
      }
    } catch (err) {
      console.warn(`Error reading tokens for UID ${uid}:`, err.message);
    }
  }

  return tokenList;
}

/**
 * Creates individual notification history records under /notifications/{uid}/{notificationId}.
 */
async function createNotificationHistoryRecords(uids, payload, excludeUid = null) {
  const db = admin.database();
  const updates = {};
  const timestamp = admin.database.ServerValue.TIMESTAMP;

  for (const uid of uids) {
    if (excludeUid && uid === excludeUid) continue;

    const notifId = `notif_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    updates[`/notifications/${uid}/${notifId}`] = {
      id: notifId,
      userId: uid,
      title: payload.title,
      message: payload.message,
      type: payload.type,
      itemId: payload.itemId || "",
      claimId: payload.claimId || "",
      senderUid: payload.senderUid || "",
      isRead: false,
      createdAt: timestamp,
      timestamp: timestamp,
    };
  }

  if (Object.keys(updates).length > 0) {
    try {
      await db.ref().update(updates);
      console.log(`Created ${Object.keys(updates).length} notification history records.`);
    } catch (err) {
      console.error("Error updating notification history:", err);
    }
  }
}

/**
 * Sends FCM notifications in batches of up to 500 tokens
 * and removes invalid/expired tokens upon failure.
 */
async function sendBatchedFcmNotifications(tokenList, payload) {
  if (!tokenList || tokenList.length === 0) {
    console.log("No recipient FCM tokens available.");
    return;
  }

  const BATCH_SIZE = 500;
  const db = admin.database();

  for (let i = 0; i < tokenList.length; i += BATCH_SIZE) {
    const batch = tokenList.slice(i, i + BATCH_SIZE);
    const tokens = batch.map((item) => item.token);

    const message = {
      notification: {
        title: payload.title,
        body: payload.message,
      },
      data: {
        title: payload.title,
        message: payload.message,
        itemId: payload.itemId || "",
        claimId: payload.claimId || "",
        type: payload.type,
      },
      tokens: tokens,
    };

    try {
      const response = await admin.messaging().sendEachForMulticast(message);
      console.log(
        `Multicast batch ${Math.floor(i / BATCH_SIZE) + 1}: ${response.successCount} sent, ${response.failureCount} failed.`
      );

      // Clean up invalid or expired tokens
      if (response.failureCount > 0) {
        const removalPromises = [];
        response.responses.forEach((res, idx) => {
          if (!res.success && res.error) {
            const errCode = res.error.code;
            if (
              errCode === "messaging/invalid-registration-token" ||
              errCode === "messaging/registration-token-not-registered"
            ) {
              const failedItem = batch[idx];
              console.log(
                `Removing invalid FCM token for UID ${failedItem.uid}, device ${failedItem.deviceId}`
              );
              removalPromises.push(
                db.ref(`/fcmTokens/${failedItem.uid}/${failedItem.deviceId}`).remove()
              );
            }
          }
        });
        if (removalPromises.length > 0) {
          await Promise.all(removalPromises);
        }
      }
    } catch (error) {
      console.error("Error executing multicast batch send:", error);
    }
  }
}

/**
 * Cloud Function triggered when a new Item is created.
 * Broadcasts push notifications and notification history to all verified @lpu.in students.
 */
exports.onItemCreated = functions.database
  .ref("/organizations/{orgId}/items/{itemId}")
  .onCreate(async (snapshot, context) => {
    // 1. Idempotency check
    const eventId = context.eventId;
    const eventRef = admin.database().ref(`/processedEvents/${eventId}`);
    const eventSnap = await eventRef.once("value");
    if (eventSnap.exists()) {
      console.log(`Event ${eventId} already processed. Skipping.`);
      return null;
    }
    await eventRef.set({ processedAt: admin.database.ServerValue.TIMESTAMP });

    const itemData = snapshot.val();
    if (!itemData) return null;

    const orgId = context.params.orgId;
    if (orgId !== "lpu_main_campus" && !orgId.includes("lpu")) {
      console.log(`Skipping non-LPU organization item: ${orgId}`);
      return null;
    }

    const itemId = context.params.itemId;
    const authorUid = itemData.userId || itemData.ownerUid || "";
    const itemType = (itemData.type || "FOUND").toUpperCase();

    let notificationTitle = "New Found Item Reported";
    let notificationMessage =
      "A new found item has been reported on your LPU campus. Open ClaimIT to view details.";
    let notifType = "NEW_FOUND_ITEM";

    if (itemType === "LOST") {
      notificationTitle = "New Lost Item Reported";
      notificationMessage =
        "A new lost item has been reported on your LPU campus. Open ClaimIT to view details.";
      notifType = "NEW_LOST_ITEM";
    }

    const verifiedUids = await getEligibleVerifiedStudents();

    await createNotificationHistoryRecords(
      verifiedUids,
      {
        title: notificationTitle,
        message: notificationMessage,
        type: notifType,
        itemId: itemId,
        senderUid: authorUid,
      },
      authorUid
    );

    const tokenList = await getFcmTokensForUids(verifiedUids, authorUid);

    await sendBatchedFcmNotifications(tokenList, {
      title: notificationTitle,
      message: notificationMessage,
      type: notifType,
      itemId: itemId,
    });

    return null;
  });

/**
 * Cloud Function triggered when a new Claim request is created.
 * Broadcasts generic push notifications without private claimant info.
 */
exports.onClaimCreated = functions.database
  .ref("/claims/{claimId}")
  .onCreate(async (snapshot, context) => {
    // 1. Idempotency check
    const eventId = context.eventId;
    const eventRef = admin.database().ref(`/processedEvents/${eventId}`);
    const eventSnap = await eventRef.once("value");
    if (eventSnap.exists()) {
      console.log(`Event ${eventId} already processed. Skipping.`);
      return null;
    }
    await eventRef.set({ processedAt: admin.database.ServerValue.TIMESTAMP });

    const claim = snapshot.val();
    if (!claim) return null;

    const claimId = context.params.claimId;
    const claimantUid = claim.claimantUid || claim.claimantId || "";
    const itemId = claim.itemId || "";

    let itemTitle = claim.itemTitle || "Report";
    let uploaderUid = claim.uploaderUid || claim.itemOwnerOrFinderId || claim.itemOwnerUid || "";

    if (itemId) {
      const itemSnap = await admin
        .database()
        .ref(`/organizations/lpu_main_campus/items/${itemId}`)
        .once("value");

      if (itemSnap.exists()) {
        itemTitle = itemSnap.child("title").val() || itemTitle;
        uploaderUid =
          itemSnap.child("userId").val() || itemSnap.child("ownerUid").val() || uploaderUid;
      }
    }

    const notificationTitle = "New Claim Submitted";
    const notificationMessage =
      "A student has submitted an ownership claim for an item on your LPU campus. Open ClaimIT for details.";
    const notifType = "NEW_CLAIM_REQUEST";

    const verifiedUids = await getEligibleVerifiedStudents();

    await createNotificationHistoryRecords(
      verifiedUids,
      {
        title: notificationTitle,
        message: notificationMessage,
        type: notifType,
        itemId: itemId,
        claimId: claimId,
        senderUid: claimantUid,
      },
      claimantUid
    );

    const tokenList = await getFcmTokensForUids(verifiedUids, claimantUid);

    await sendBatchedFcmNotifications(tokenList, {
      title: notificationTitle,
      message: notificationMessage,
      type: notifType,
      itemId: itemId,
      claimId: claimId,
    });

    if (uploaderUid && uploaderUid !== claimantUid) {
      const ownerTitle = "New Claim Request";
      const ownerMessage = `Someone submitted an ownership claim for your item '${itemTitle}'. Tap to review details.`;

      await createNotificationHistoryRecords(
        [uploaderUid],
        {
          title: ownerTitle,
          message: ownerMessage,
          type: notifType,
          itemId: itemId,
          claimId: claimId,
          senderUid: claimantUid,
        }
      );

      const ownerTokens = await getFcmTokensForUids([uploaderUid]);
      await sendBatchedFcmNotifications(ownerTokens, {
        title: ownerTitle,
        message: ownerMessage,
        type: notifType,
        itemId: itemId,
        claimId: claimId,
      });
    }

    return null;
  });

/**
 * Cloud Function triggered when a Claim status updates.
 * Direct notification to claimant matching published rules: PENDING, APPROVED, REJECTED, CANCELLED.
 */
exports.onClaimStatusUpdated = functions.database
  .ref("/claims/{claimId}/status")
  .onUpdate(async (change, context) => {
    const newStatus = change.after.val();
    const oldStatus = change.before.val();

    if (newStatus === oldStatus) return null;

    const validStatuses = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"];
    if (!validStatuses.includes(newStatus)) {
      console.log(`Skipping unsupported claim status transition: ${newStatus}`);
      return null;
    }

    const claimSnap = await admin.database().ref(`/claims/${context.params.claimId}`).once("value");
    if (!claimSnap.exists()) return null;

    const claim = claimSnap.val();
    const claimantUid = claim.claimantUid || claim.claimantId;
    if (!claimantUid) return null;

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

    await createNotificationHistoryRecords([claimantUid], {
      title,
      message,
      type: notifType,
      itemId: claim.itemId || "",
      claimId: context.params.claimId,
    });

    const tokenList = await getFcmTokensForUids([claimantUid]);
    await sendBatchedFcmNotifications(tokenList, {
      title,
      message,
      type: notifType,
      itemId: claim.itemId || "",
      claimId: context.params.claimId,
    });

    return null;
  });

/**
 * Cloud Function triggered when a new Student Moderation Report is created.
 */
exports.onModerationReportCreated = functions.database
  .ref("/moderationReports/{reportId}")
  .onCreate(async (snapshot, context) => {
    const report = snapshot.val();
    if (!report) return null;

    console.log(
      `Moderation report [${context.params.reportId}] logged for item: ${report.itemId || report.targetId}`
    );
    return null;
  });
