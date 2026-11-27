const crypto = require("node:crypto");
const admin = require("firebase-admin");
const functions = require("firebase-functions/v1");

admin.initializeApp();

const db = admin.firestore();
const REGION = "asia-south1";
const callable = (handler) => functions.region(REGION).https.onCall(handler);
const fail = (code, message) => { throw new functions.https.HttpsError(code, message); };
const allowedDurations = new Set(["1h", "2h", "1d", "2d", "1w", "2w", "3w", "1m", "2m", "3m", "4m", "1y", "2y"]);

function requireUser(context) {
  if (!context.auth) fail("unauthenticated", "Sign in to continue.");
  return context.auth.uid;
}

function requireAdmin(context) {
  const uid = requireUser(context);
  if (context.auth.token.admin !== true) fail("permission-denied", "Administrator access is required.");
  return uid;
}

function parseDuration(duration) {
  const value = String(duration || "").trim();
  if (!allowedDurations.has(value)) {
    fail("failed-precondition", "Plan duration must be one of the supported formats, such as 1h, 1d, 1w, 1m, or 1y.");
  }
  return { amount: Number(value.slice(0, -1)), unit: value.slice(-1) };
}

function calculateExpiry(startTime, duration) {
  const { amount, unit } = parseDuration(duration);
  const expiry = new Date(startTime);
  if (unit === "h") {
    expiry.setUTCHours(expiry.getUTCHours() + amount);
  } else if (unit === "d" || unit === "w") {
    expiry.setUTCDate(expiry.getUTCDate() + amount * (unit === "w" ? 7 : 1));
  } else if (unit === "m") {
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + amount);
    const lastDay = new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate();
    expiry.setUTCDate(Math.min(day, lastDay));
  } else if (unit === "y") {
    const day = expiry.getUTCDate();
    const month = expiry.getUTCMonth();
    expiry.setUTCDate(1);
    expiry.setUTCFullYear(expiry.getUTCFullYear() + amount);
    const lastDay = new Date(Date.UTC(expiry.getUTCFullYear(), month + 1, 0)).getUTCDate();
    expiry.setUTCDate(Math.min(day, lastDay));
  }
  return expiry.getTime();
}

function getSubscriptionUpdate(user, gameId, planId, plan) {
  const currentSubscription = user.subscriptions && user.subscriptions[gameId];
  const currentExpiry = currentSubscription && currentSubscription.expiry
    ? currentSubscription.expiry.toMillis()
    : 0;
  const expiry = admin.firestore.Timestamp.fromMillis(calculateExpiry(Math.max(Date.now(), currentExpiry), plan.duration));
  const subscriptions = {
    ...(user.subscriptions || {}),
    [gameId]: { planId, planName: plan.planName, expiry }
  };
  const latestExpiry = Object.values(subscriptions).reduce((latest, subscription) => {
    const timestamp = subscription.expiry && subscription.expiry.toMillis ? subscription.expiry.toMillis() : 0;
    return Math.max(latest, timestamp);
  }, 0);

  return {
    expiry,
    updates: {
      subscriptions,
      subscriptionStatus: "Active",
      subscriptionExpiry: admin.firestore.Timestamp.fromMillis(latestExpiry),
      activeSubscriptionPlan: plan.planName
    }
  };
}

exports.createUserProfile = functions.region(REGION).auth.user().onCreate(async (user) => {
  const profile = {
    userId: user.uid,
    fullName: user.displayName || "",
    email: user.email || "",
    profileImage: user.photoURL || "",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    subscriptionStatus: "Inactive",
    subscriptionExpiry: null,
    activeSubscriptionPlan: null,
    subscriptions: {},
    balance: 0
  };
  await db.collection("users").doc(user.uid).create(profile).catch(async (error) => {
    if (error.code !== 6 && error.code !== "already-exists") throw error;
  });
});

exports.syncUserProfile = callable(async (_data, context) => {
  const uid = requireUser(context);
  const authUser = await admin.auth().getUser(uid);
  const profileRef = db.collection("users").doc(uid);
  const profileData = {
    userId: uid,
    fullName: authUser.displayName || "",
    email: authUser.email || "",
    profileImage: authUser.photoURL || ""
  };
  await db.runTransaction(async (transaction) => {
    const profileSnapshot = await transaction.get(profileRef);
    if (profileSnapshot.exists) {
      const updates = { ...profileData };
      if (typeof profileSnapshot.get("balance") !== "number") updates.balance = 0;
      transaction.update(profileRef, updates);
    } else {
      transaction.create(profileRef, {
        ...profileData,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        subscriptionStatus: "Inactive",
        subscriptionExpiry: null,
        activeSubscriptionPlan: null,
        subscriptions: {},
        balance: 0
      });
    }
  });
  return { synced: true };
});

exports.submitPayment = callable(async (data, context) => {
  const uid = requireUser(context);
  const planId = String(data.planId || "").trim();
  const gameId = String(data.gameId || "").trim();
  const paymentMethodId = String(data.paymentMethodId || "").trim();
  const transactionId = String(data.transactionId || "").trim();
  if (!planId || !gameId || !paymentMethodId || transactionId.length < 4 || transactionId.length > 100) {
    fail("invalid-argument", "Provide a valid plan, game, payment method, and transaction ID.");
  }

  const planRef = db.collection("subscription_plans").doc(planId);
  const methodRef = db.collection("payment_methods").doc(paymentMethodId);
  const normalizedTransaction = transactionId.toUpperCase();
  const paymentKey = crypto.createHash("sha256").update(normalizedTransaction).digest("hex");
  const paymentRef = db.collection("payments").doc(`tx_${paymentKey}`);

  return db.runTransaction(async (transaction) => {
    const [planSnapshot, methodSnapshot, existingPayment] = await Promise.all([
      transaction.get(planRef),
      transaction.get(methodRef),
      transaction.get(paymentRef)
    ]);
    if (!planSnapshot.exists || !planSnapshot.get("isActive")) fail("failed-precondition", "This subscription plan is unavailable.");
    if (!methodSnapshot.exists || !methodSnapshot.get("isActive")) fail("failed-precondition", "This payment method is unavailable.");
    const plan = planSnapshot.data();
    const method = methodSnapshot.data();
    parseDuration(plan.duration);
    if (plan.gameId && plan.gameId !== gameId) fail("failed-precondition", "This plan does not include the selected game.");
    if (existingPayment.exists) fail("already-exists", "This transaction ID has already been submitted.");
    if (!Number.isSafeInteger(Number(plan.price)) || Number(plan.price) < 1) fail("failed-precondition", "The selected plan has an invalid price.");

    transaction.create(paymentRef, {
      userId: uid,
      gameId,
      paymentMethod: method.methodName,
      paymentMethodId,
      transactionId,
      amount: Number(plan.price),
      selectedPlan: plan.planName,
      selectedPlanId: planId,
      duration: plan.duration,
      paymentStatus: "Pending",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      verifiedAt: null
    });
    return { paymentId: paymentRef.id, paymentStatus: "Pending" };
  });
});

exports.reviewPayment = callable(async (data, context) => {
  requireAdmin(context);
  const paymentId = String(data.paymentId || "").trim();
  const decision = String(data.decision || "").trim();
  if (!/^tx_[a-f0-9]{64}$/.test(paymentId) || !["approve", "reject"].includes(decision)) {
    fail("invalid-argument", "Provide a valid payment and decision.");
  }

  const paymentRef = db.collection("payments").doc(paymentId);
  return db.runTransaction(async (transaction) => {
    const paymentSnapshot = await transaction.get(paymentRef);
    if (!paymentSnapshot.exists) fail("not-found", "Payment request was not found.");
    const payment = paymentSnapshot.data();
    if (payment.paymentStatus !== "Pending") fail("failed-precondition", "Only pending payments can be reviewed.");

    if (decision === "reject") {
      transaction.update(paymentRef, {
        paymentStatus: "Rejected",
        verifiedAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return { paymentStatus: "Rejected" };
    }

    const userRef = db.collection("users").doc(payment.userId);
    const planRef = db.collection("subscription_plans").doc(payment.selectedPlanId);
    const [userSnapshot, planSnapshot] = await Promise.all([transaction.get(userRef), transaction.get(planRef)]);
    if (!userSnapshot.exists || !planSnapshot.exists) fail("failed-precondition", "The user or subscription plan no longer exists.");
    const plan = planSnapshot.data();
    if (!plan.isActive) fail("failed-precondition", "This subscription plan is no longer active.");
    if (Number(payment.amount) !== Number(plan.price) || payment.selectedPlan !== plan.planName) {
      fail("failed-precondition", "Payment amount does not match the current subscription plan.");
    }
    if (plan.gameId && plan.gameId !== payment.gameId) fail("failed-precondition", "The selected plan does not include this game.");

    const subscription = getSubscriptionUpdate(userSnapshot.data(), payment.gameId, payment.selectedPlanId, plan);
    transaction.update(userRef, subscription.updates);
    transaction.update(paymentRef, {
      paymentStatus: "Approved",
      duration: plan.duration,
      verifiedAt: admin.firestore.FieldValue.serverTimestamp()
    });
    return { paymentStatus: "Approved", subscriptionExpiry: subscription.expiry.toDate().toISOString() };
  });
});

exports.checkGameAccess = callable(async (data, context) => {
  const uid = requireUser(context);
  const gameId = String(data.gameId || "").trim();
  if (!/^[a-z0-9-]{2,80}$/.test(gameId)) fail("invalid-argument", "Provide a valid game ID.");
  const userSnapshot = await db.collection("users").doc(uid).get();
  if (!userSnapshot.exists) return { allowed: false };
  const subscription = userSnapshot.get(`subscriptions.${gameId}`);
  const expiry = subscription && subscription.expiry;
  const allowed = Boolean(expiry && expiry.toMillis() > Date.now());
  return {
    allowed,
    subscriptionExpiry: allowed ? expiry.toDate().toISOString() : null
  };
});
