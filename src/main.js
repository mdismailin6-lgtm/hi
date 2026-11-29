import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile
} from "firebase/auth";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "./firebase.js";
import { battleColors, countries, games, streamPackages } from "./countries.js";
import { countryFlagMarkup } from "./flag-art.js";
import { createFlagArena, drawFlagArena, getParticipants, stepFlagArena } from "./game-engine.js";
import {
  enqueueGameRound,
  getGameSettings,
  getGameStats,
  getPendingGameRounds,
  removePendingGameRound,
  saveGameSettings,
  saveGameStats
} from "./local-game-store.js";

const serviceVideos = {
  applications: new URL("./service-application.mp4", import.meta.url).href,
  stream: new URL("./service-stream.mp4", import.meta.url).href,
  orders: new URL("./service-orders.mp4", import.meta.url).href,
  user: new URL("./user.mp4", import.meta.url).href,
  support: new URL("./service-support.mp4", import.meta.url).href,
  plans: new URL("./plans.mp4", import.meta.url).href,
  more: new URL("./service-more.mp4", import.meta.url).href
};
const streamPackageName = (game) => streamPackages.find((item) => item.id === game.id)?.name || game.name;

const app = document.querySelector("#app");
const state = {
  user: null,
  profile: null,
  profileOpen: false,
  plans: [],
  methods: [],
  payments: [],
  adminPayments: [],
  users: [],
  isAdmin: false,
  view: "home",
  authReturnView: "home",
  gameReturnView: "streams",
  selectedGame: games[0],
  selectedStreamPlanId: "",
  paymentPlan: null,
  balancePurchaseRequestId: "",
  game: null,
  settings: null,
  settingsOpen: false,
  stats: null,
  arenaWorld: null,
  playing: false,
  animationFrame: null,
  lastFrameTime: 0,
  roundResultSaved: false,
  arenaRoundId: "",
  gameExpiry: 0,
  gameSessionId: 0,
  roundTimer: null,
  leaderboardTimer: null,
  sessionRounds: 0,
  message: "",
  messageType: "info"
};

let unsubscribeAccountListeners = [];
let unsubscribeCatalogListeners = [];
let speechSynthesisUnlocked = false;
let speechUnsupportedNotified = false;

const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const money = (amount) => `৳${Number(amount).toLocaleString("en-BD")}`;
const planDurations = ["1h", "1d", "1m", "15d", "1y", "2h", "2d", "1w", "2w", "3w", "2m", "3m", "4m", "2y"];
const planDurationLabels = {
  "1h": "১ ঘণ্টা", "2h": "২ ঘণ্টা",
  "1d": "১ দিন", "2d": "২ দিন", "15d": "১৫ দিন",
  "1w": "১ সপ্তাহ", "2w": "২ সপ্তাহ", "3w": "৩ সপ্তাহ",
  "1m": "১ মাস", "2m": "২ মাস", "3m": "৩ মাস", "4m": "৪ মাস",
  "1y": "১ বছর", "2y": "২ বছর"
};
const brandLogo = new URL("./allvs-logo.png", import.meta.url).href;
const paymentLogoAssets = {
  bkash: new URL("./bkash.png", import.meta.url).href,
  cellfin: new URL("./cellfin.png", import.meta.url).href,
  islami_bank: new URL("./islami_bank.png", import.meta.url).href,
  mcash: new URL("./mcash.png", import.meta.url).href,
  nagad: new URL("./nagad.png", import.meta.url).href,
  ok_wallet: new URL("./ok_wallet.png", import.meta.url).href,
  rocket: new URL("./rocket.png", import.meta.url).href,
  surecash: new URL("./surecash.png", import.meta.url).href,
  tap: new URL("./tap.png", import.meta.url).href,
  upay: new URL("./upay.png", import.meta.url).href
};

function renderDurationField(value = "") {
  const preservedOption = value && !planDurations.includes(value)
    ? `<option value="${escapeHtml(value)}" selected>অসমর্থিত মেয়াদ (${escapeHtml(value)})</option>`
    : "";
  const emptyOption = value ? "" : `<option value="" selected disabled>মেয়াদ বেছে নিন</option>`;
  const durationOptions = planDurations.map((duration) => `<option value="${duration}" ${duration === value ? "selected" : ""}>${planDurationLabels[duration]} (${duration})</option>`).join("");
  return `<label>মেয়াদ<select name="duration" required>${emptyOption}${preservedOption}${durationOptions}</select></label>`;
}

function getPaymentLogo(method) {
  const key = String(method.logo || method.methodName || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return paymentLogoAssets[key] || "";
}

function instructionsText(value) {
  return Array.isArray(value) ? value.map(String).join("\n") : String(value || "");
}

function renderPaymentMethodDetails(method) {
  const logo = getPaymentLogo(method);
  const methodName = String(method.methodName || "Payment method");
  const instructions = instructionsText(method.instructions)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(escapeHtml)
    .join("<br>");
  return `<div class="payment-method-detail">${logo ? `<img src="${logo}" alt="">` : `<span class="payment-method-fallback">${escapeHtml(methodName.slice(0, 1).toUpperCase())}</span>`}<div><b>${escapeHtml(methodName)}</b><small>${escapeHtml(method.accountNumber || "")}</small></div></div><div class="payment-method-copy">${instructions}</div>`;
}

function timestampMillis(value) {
  return value && typeof value.toMillis === "function" ? value.toMillis() : 0;
}

function calculateDurationExpiry(startMillis, duration) {
  const match = /^(\d+)([hdwmy])$/.exec(String(duration || ""));
  if (!match) return 0;
  const amount = Number(match[1]);
  const unit = match[2];
  const expiry = new Date(startMillis);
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

function getGameSubscriptionExpiry(gameId) {
  const purchases = state.payments
    .filter((payment) => payment.gameId === gameId && payment.paymentStatus === "Approved")
    .map((payment) => ({
      createdAt: timestampMillis(payment.verifiedAt) || timestampMillis(payment.createdAt),
      duration: payment.duration || state.plans.find((plan) => plan.id === payment.selectedPlanId)?.duration
    }))
    .filter((payment) => payment.createdAt && planDurations.includes(payment.duration))
    .sort((a, b) => a.createdAt - b.createdAt);

  let expiry = 0;
  purchases.forEach((payment) => {
    expiry = calculateDurationExpiry(Math.max(expiry, payment.createdAt), payment.duration);
  });
  const legacyExpiry = timestampMillis(state.profile?.subscriptions?.[gameId]?.expiry);
  return Math.max(expiry, legacyExpiry);
}

function getLatestSubscriptionExpiry() {
  const gameIds = new Set([
    ...Object.keys(state.profile?.subscriptions || {}),
    ...state.payments.map((payment) => payment.gameId).filter(Boolean)
  ]);
  return Math.max(
    timestampMillis(state.profile?.subscriptionExpiry),
    ...[...gameIds].map(getGameSubscriptionExpiry)
  );
}

function getActiveSubscriptions() {
  const gameIds = new Set([
    ...Object.keys(state.profile?.subscriptions || {}),
    ...state.payments
      .filter((payment) => payment.paymentStatus === "Approved")
      .map((payment) => payment.gameId)
      .filter(Boolean)
  ]);
  return [...gameIds]
    .map((gameId) => {
      const subscription = state.profile?.subscriptions?.[gameId];
      const payment = state.payments.find((item) => item.gameId === gameId && item.paymentStatus === "Approved");
      return {
        gameId,
        planName: subscription?.planName || payment?.selectedPlan || "Subscription plan",
        expiry: getGameSubscriptionExpiry(gameId)
      };
    })
    .filter((subscription) => subscription.expiry > Date.now());
}

function renderPlayButton(gameId) {
  const game = games.find((item) => item.id === gameId);
  if (!state.user || !game || getGameSubscriptionExpiry(gameId) <= Date.now()) return "";
  return `<button type="button" class="button button-primary" data-play-game="${escapeHtml(gameId)}">▶ Play Now</button>`;
}

async function ensureUserProfile(user) {
  const profileRef = doc(db, "users", user.uid);
  await runTransaction(db, async (transaction) => {
    const profileSnapshot = await transaction.get(profileRef);
    if (profileSnapshot.exists()) return;
    transaction.set(profileRef, {
      userId: user.uid,
      fullName: user.displayName || "",
      email: user.email || "",
      profileImage: user.photoURL || "",
      createdAt: serverTimestamp(),
      subscriptionStatus: "Inactive",
      subscriptionExpiry: null,
      activeSubscriptionPlan: null,
      subscriptions: {},
      balance: 0
    });
  });
  const profileSnapshot = await getDoc(profileRef);
  if (!profileSnapshot.exists()) throw new Error("User profile was not created.");
  const existingProfile = profileSnapshot.data();
  const metadata = {};
  if (user.displayName && existingProfile.fullName !== user.displayName) metadata.fullName = user.displayName;
  if (user.photoURL && existingProfile.profileImage !== user.photoURL) metadata.profileImage = user.photoURL;
  if (!Object.prototype.hasOwnProperty.call(existingProfile, "balance")) {
    await updateDoc(profileRef, { balance: 0 });
  }
  if (Object.keys(metadata).length) await updateDoc(profileRef, metadata);
}

async function purchasePlanWithBalance(planId, gameId, purchaseRequestId) {
  const user = state.user;
  if (!user) throw new Error("কেনার আগে লগ ইন করুন।");

  const userRef = doc(db, "users", user.uid);
  const planRef = doc(db, "subscription_plans", planId);
  const paymentId = `bal_${user.uid}_${purchaseRequestId}`;
  const paymentRef = doc(db, "payments", paymentId);

  return runTransaction(db, async (transaction) => {
    const [userSnapshot, planSnapshot, paymentSnapshot] = await Promise.all([
      transaction.get(userRef),
      transaction.get(planRef),
      transaction.get(paymentRef)
    ]);

    if (paymentSnapshot.exists()) {
      const payment = paymentSnapshot.data();
      if (payment.userId !== user.uid || payment.paymentMethod !== "Balance" || payment.paymentStatus !== "Approved") {
        throw new Error("এই purchase request আগে ব্যবহার করা হয়েছে।");
      }
      return payment;
    }

    if (!userSnapshot.exists()) throw new Error("আপনার user profile পাওয়া যায়নি।");
    if (!planSnapshot.exists() || planSnapshot.data().isActive !== true) throw new Error("এই plan এখন কেনা যাচ্ছে না।");
    const profile = userSnapshot.data();
    const plan = planSnapshot.data();
    const price = Number(plan.price);
    const balance = Number(profile.balance);
    if (!Number.isSafeInteger(price) || price < 1) throw new Error("Plan-এর মূল্য সঠিক নয়।");
    if (!Number.isSafeInteger(balance) || balance < 0) throw new Error("আপনার balance সঠিক নয়।");
    if (balance < price) throw new Error("এই plan কেনার জন্য balance পর্যাপ্ত নয়।");
    if (plan.gameId && plan.gameId !== gameId) throw new Error("এই প্যাকেজটি নির্বাচিত সার্ভিসের জন্য নয়।");
    if (!planDurations.includes(plan.duration)) throw new Error("Plan-এর মেয়াদ সঠিক নয়।");

    const subscription = {
      ...(profile.subscriptions || {}),
      [gameId]: {
        planId,
        planName: plan.planName,
        duration: plan.duration,
        expiry: Timestamp.fromMillis(
          calculateDurationExpiry(
            Math.max(Date.now(), timestampMillis(profile.subscriptions?.[gameId]?.expiry)),
            plan.duration
          )
        ),
        startedAt: serverTimestamp(),
        purchaseId: paymentId
      }
    };
    const latestExpiry = Timestamp.fromMillis(
      Object.values(subscription).reduce((latest, item) => {
        return Math.max(latest, timestampMillis(item.expiry));
      }, 0)
    );
    const timestamp = serverTimestamp();
    const payment = {
      userId: user.uid,
      gameId,
      paymentMethod: "Balance",
      paymentMethodId: null,
      transactionId: paymentId,
      purchaseMethod: "balance",
      amount: price,
      selectedPlan: plan.planName,
      selectedPlanId: planId,
      duration: plan.duration,
      paymentStatus: "Approved",
      createdAt: timestamp,
      verifiedAt: timestamp
    };

    transaction.update(userRef, {
      balance: balance - price,
      lastBalancePurchaseId: paymentId,
      subscriptions: subscription,
      subscriptionStatus: "Active",
      subscriptionExpiry: latestExpiry,
      activeSubscriptionPlan: plan.planName
    });
    transaction.set(paymentRef, payment);
    return payment;
  });
}

function notify(message, type = "info") {
  state.message = message;
  state.messageType = type;
  render();
  window.setTimeout(() => {
    if (state.message === message) {
      state.message = "";
      render();
    }
  }, 4500);
}

function callableErrorMessage(error, fallback) {
  const code = error && error.code;
  if (code === "functions/internal" || code === "functions/unavailable" || code === "functions/not-found") {
    return "এই মুহূর্তে balance দিয়ে কেনা সম্পন্ন হয়নি। আপনার balance থেকে টাকা কাটা হয়নি—পরে আবার চেষ্টা করুন।";
  }
  return error && error.message ? error.message : fallback;
}

function navLink(view, label, icon) {
  return `<button class="nav-link ${state.view === view ? "active" : ""}" data-view="${view}" aria-label="${escapeHtml(label)}"><span aria-hidden="true">${icon}</span></button>`;
}

function mediaVideo(source, className) {
  return `<video class="${className}" src="${escapeHtml(source)}" autoplay muted loop playsinline preload="metadata" aria-hidden="true" tabindex="-1"></video>`;
}

function renderPageTitle(eyebrow, title, description, videoSource) {
  return `<div class="page-title page-title-with-video">${mediaVideo(videoSource, "page-title-video")}<div class="page-title-copy"><span class="eyebrow">${escapeHtml(eyebrow)}</span><h1>${escapeHtml(title)}</h1>${description ? `<p>${escapeHtml(description)}</p>` : ""}</div></div>`;
}

function renderHeader() {
  if (state.view === "game") return "";
  const displayName = state.user ? (state.user.displayName || state.user.email) : "লগ ইন";
  const mobileLabel = state.user ? "Account" : "Log In";
  return `
    <header class="topbar">
      <a class="brand" href="#" data-view="home"><img class="brand-logo" src="${brandLogo}" alt=""><span>allvs<span class="brand-dot">.</span></span></a>
      <div class="top-actions">
        <button class="profile-button" data-view="profile" aria-haspopup="dialog" aria-expanded="${state.profileOpen}"><span class="avatar">${state.user ? escapeHtml((state.user.displayName || state.user.email || "U").slice(0, 1).toUpperCase()) : "♙"}</span><span class="desktop-profile-label">${escapeHtml(displayName)}</span><span class="mobile-profile-label">${mobileLabel}</span></button>
      </div>
    </header>`;
}

function renderHome() {
  const streamGame = games.find((game) => game.serviceType === "stream");
  if (!streamGame) throw new Error("Live Stream category is not configured.");
  return `
    <main class="home-page">
      <section class="hero">
        <iframe class="hero-video" src="https://www.youtube-nocookie.com/embed/YxJjFjP0crs?rel=0&amp;playsinline=1" title="Patar Bashori | Coke Studio Bangla | Season 4 | Ishaan x Sunidhi | Adit Rahman" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
      </section>
      <div class="home-announcement"><span class="announcement-icon" aria-hidden="true"><span>📢</span><b>NOTICE</b></span><div class="announcement-marquee"><div class="announcement-track"><div class="announcement-content"><span>Stream content ও application sales আলাদা পেজে সাজানো হয়েছে।</span><a href="https://t.me/Gifts_Lys" target="_blank" rel="noopener noreferrer">Telegram সাপোর্ট</a></div><div class="announcement-content" aria-hidden="true"><span>Stream content ও application sales আলাদা পেজে সাজানো হয়েছে।</span><span>Telegram সাপোর্ট</span></div></div></div></div>
      <section class="quick-access" aria-label="Main menu">
        <button class="quick-link" data-view="streams">${mediaVideo(serviceVideos.stream, "quick-link-video")}<small>Stream</small></button>
        <button class="quick-link" data-view="applications">${mediaVideo(serviceVideos.applications, "quick-link-video")}<small>Applications</small></button>
        <button class="quick-link" data-view="orders">${mediaVideo(serviceVideos.orders, "quick-link-video")}<small>Orders</small></button>
        <button class="quick-link" data-view="support">${mediaVideo(serviceVideos.support, "quick-link-video")}<small>Support</small></button>
        <button class="quick-link" data-view="plan-catalog">${mediaVideo(serviceVideos.plans, "quick-link-video")}<small>Plans</small></button>
        <button class="quick-link" data-view="more">${mediaVideo(serviceVideos.more, "quick-link-video")}<small>More...</small></button>
      </section>
      <section class="section-block home-stream-section">
        <div class="section-heading"><div><span class="eyebrow">${escapeHtml(streamGame.category)}</span><h2>${escapeHtml(streamGame.name)}</h2></div><button class="text-button" data-view="streams">সব দেখুন <span>→</span></button></div>
        <p class="home-stream-description">${escapeHtml(streamGame.description)}</p>
        ${renderStreamPackageCards()}
      </section>
    </main>`;
}

function renderStreamPackageCards() {
  return `<div class="stream-package-grid" role="list">${streamPackages.map((streamPackage) => `
      <article class="home-stream-card">
        <div class="home-stream-art"><img class="home-stream-art-image" src="${streamPackage.artwork}" alt=""><span class="live-badge"><i></i> LIVE STREAM PACKAGE</span></div>
        <div class="home-stream-card-body">
          <span class="eyebrow">STREAM PACKAGE</span>
          <h3>${escapeHtml(streamPackage.name)}</h3>
          <p>${escapeHtml(streamPackage.description)}</p>
          <div class="home-stream-card-footer"><button class="card-play" data-game="${escapeHtml(streamPackage.id)}">প্যাকেজ দেখুন <span>→</span></button></div>
        </div>
      </article>`).join("")}</div>`;
}

function renderStreams() {
  const streamGame = games.find((game) => game.serviceType === "stream");
  if (!streamGame) throw new Error("Live Stream category is not configured.");
  return `<main class="page-shell plans-page"><div class="page-title"><span class="eyebrow">${escapeHtml(streamGame.category)}</span><h1>${escapeHtml(streamGame.name)}</h1><p>${escapeHtml(streamGame.description)}</p></div>${renderStreamPackageCards()}</main>`;
}

function renderStreamPackageDetail() {
  const streamPackage = streamPackages.find((item) => item.id === state.selectedGame.id);
  if (!streamPackage) throw new Error("Selected Live Stream package is not configured.");
  const streamGame = games.find((game) => game.id === streamPackage.id);
  const plans = state.plans
    .filter((plan) => plan.isActive && (!plan.gameId || plan.gameId === streamPackage.id) && planDurations.includes(plan.duration))
    .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const selectedPlan = plans.find((plan) => plan.id === state.selectedStreamPlanId) || plans[0];
  const durationLabel = selectedPlan ? planDurationLabels[selectedPlan.duration] || selectedPlan.duration : "";
  return `<main class="page-shell plans-page">
    <section class="stream-detail-layout">
      <div class="stream-detail-media">
        <div class="stream-detail-art"><img src="${streamPackage.artwork}" alt="${escapeHtml(streamPackage.name)}"><span class="stream-detail-live"><i></i> LIVE STREAM</span><span class="stream-detail-art-label">COUNTRY FLAG<br><strong>LIVE STREAM</strong></span></div>
        <div class="stream-detail-caption"><span class="stream-detail-caption-icon" aria-hidden="true">▶</span><span><b>Country Flags Battle</b><small>Live stream package</small></span><span class="stream-detail-caption-dot" aria-hidden="true">●</span></div>
      </div>
      <section class="stream-detail-card" aria-labelledby="stream-detail-heading">
        <div class="stream-detail-heading"><div><span class="eyebrow">LIVE STREAM PACKAGE</span><h1 id="stream-detail-heading">${escapeHtml(streamPackage.name)}</h1></div><span class="stream-detail-mark" aria-hidden="true">✦</span></div>
        <p class="stream-detail-description">${escapeHtml(streamPackage.description)}</p>
        <div class="stream-detail-tags"><span>Live Stream</span><span>Subscription required</span></div>
        ${selectedPlan ? `<div class="stream-detail-price"><strong>${money(selectedPlan.price)}</strong><span>${escapeHtml(durationLabel)} access</span></div>` : `<div class="stream-detail-price stream-detail-price-empty"><strong>প্ল্যান নির্বাচন করুন</strong><span>মূল্য ও মেয়াদ এখানে দেখানো হবে</span></div>`}
        <div class="stream-period-heading"><h2>Subscription period</h2><span>আপনার পছন্দের মেয়াদ বেছে নিন</span></div>
        ${plans.length ? `<div class="stream-period-grid" aria-label="Subscription plans">${plans.map((plan) => {
          const isSelected = selectedPlan.id === plan.id;
          return `<button type="button" class="stream-period-option${isSelected ? " is-selected" : ""}" data-select-stream-plan="${escapeHtml(plan.id)}" aria-pressed="${isSelected}"><span class="stream-period-name">${escapeHtml(planDurationLabels[plan.duration] || plan.duration)}</span><span class="stream-period-plan">${escapeHtml(plan.planName || "Subscription plan")}</span><span class="stream-period-price">${money(plan.price)}</span></button>`;
        }).join("")}</div>` : `<div class="stream-period-empty">এই প্যাকেজের জন্য এখনো কোনো active plan নেই। অ্যাডমিন প্যানেলে plan যোগ করলে এখানে দেখা যাবে।</div>`}
        <div class="stream-detail-actions">
          ${selectedPlan ? `<button type="button" class="button stream-subscribe-button" data-subscribe="${escapeHtml(selectedPlan.id)}">Subscribe now <span aria-hidden="true">→</span></button>` : ""}
          ${streamGame ? renderPlayButton(streamGame.id) : ""}
          <button type="button" class="stream-all-plans" data-view="plan-catalog">সব প্ল্যান দেখুন <span aria-hidden="true">→</span></button>
        </div>
      </section>
    </section>
    ${state.paymentPlan ? renderPlanPurchaseModal() : ""}
  </main>`;
}

function serviceCategoryGrid(items) {
  return `<div class="game-grid service-category-grid">${items.map((service, index) => `
    <article class="game-card">
      <div class="game-cover cover-${index + 1}">${mediaVideo(serviceVideos[service.serviceType], "service-category-video")}<span class="live-badge"><i></i> ${escapeHtml(service.category)}</span><span class="cover-number">0${index + 1}</span></div>
      <div class="game-card-body"><span class="eyebrow">${escapeHtml(service.category)}</span><h3>${escapeHtml(service.name)}</h3>${service.description ? `<p>${escapeHtml(service.description)}</p>` : ""}<div class="card-footer"><button class="card-play" data-view="${service.serviceType === "stream" ? "streams" : "applications"}">দেখুন</button></div></div>
    </article>`).join("")}</div>`;
}

function renderGames() {
  return `<main class="page-shell"><div class="page-title"><span class="eyebrow">SALES CATEGORIES</span><h1>Stream ও Applications</h1><p>লাইভ স্ট্রিম এবং বিক্রির application আলাদা করে দেখুন।</p></div>${serviceCategoryGrid(games)}</main>`;
}

function renderPlans() {
  const game = state.selectedGame;
  const plans = state.plans.filter((plan) => plan.isActive && plan.gameId === game.id && planDurations.includes(plan.duration)).sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const pageTitle = renderPageTitle("SERVICE PLANS", game.name, "", serviceVideos[game.serviceType]);
  return `<main class="page-shell plans-page">${pageTitle}
    ${renderPlayButton(game.id)}
    ${plans.length ? `<div class="plan-grid">${plans.map((plan) => renderPlanCard(plan, game)).join("")}</div>` : `<div class="empty-state"><span>✦</span><h3>এখনো কোনো প্ল্যান নেই</h3><p>অ্যাডমিন প্যানেল থেকে এই সার্ভিসের জন্য প্ল্যান যোগ করুন।</p></div>`}
    ${renderPlanPurchaseModal()}
  </main>`;
}

function renderPlanPurchaseModal() {
  const loginNotice = !state.user ? `<div class="notice">পেমেন্ট রিকোয়েস্টের আগে <button class="inline-button" data-view="profile">লগ ইন করুন</button>।</div>` : "";
  if (!state.paymentPlan) return loginNotice;
  const methods = state.methods.filter((method) => method.isActive).sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const availableBalance = Number(state.profile?.balance || 0);
  const balanceCanCoverPlan = availableBalance >= Number(state.paymentPlan.price);
  return `<div class="modal-backdrop" data-close-modal><form class="modal-card" id="payment-form"><button type="button" class="modal-close" data-close-modal aria-label="বন্ধ করুন">×</button><span class="eyebrow">PAYMENT OPTIONS</span><h2>পেমেন্ট পদ্ধতি বেছে নিন</h2><p>নির্বাচিত প্ল্যান: <b>${escapeHtml(state.paymentPlan.duration)} — ${money(state.paymentPlan.price)}</b></p>
      <section class="balance-purchase"><div><small>আপনার balance</small><strong>${money(availableBalance)}</strong></div><button class="button button-primary full-width" type="button" id="balance-purchase-button" ${balanceCanCoverPlan ? "" : "disabled"}>Balance দিয়ে কিনুন — ${money(state.paymentPlan.price)}</button>${balanceCanCoverPlan ? "" : `<small>Balance পর্যাপ্ত নয়। Transaction ID payment option ব্যবহার করুন।</small>`}</section>
      <p class="payment-choice-separator">অথবা transaction ID দিয়ে পেমেন্ট করুন</p>
      ${methods.length ? `<label>পেমেন্ট মাধ্যম<select name="paymentMethod" required>${methods.map((method) => `<option value="${escapeHtml(method.id)}">${escapeHtml(method.methodName)}</option>`).join("")}</select></label><div class="payment-instructions" id="payment-instructions">${renderPaymentMethodDetails(methods[0])}</div><label>Transaction ID<input name="transactionId" required minlength="4" maxlength="100" autocomplete="off" placeholder="আপনার ট্রানজ্যাকশন আইডি"></label><button class="button button-primary full-width" type="submit">পেমেন্ট রিকোয়েস্ট পাঠান</button><small>রিকোয়েস্টটি Pending থাকবে, যতক্ষণ না অ্যাডমিন পেমেন্ট যাচাই করেন।</small>` : `<div class="empty-state compact">কোনো Active payment method নেই। অ্যাডমিনকে Firestore-এর <b>payment_methods</b>-এ সঠিক methodName, accountNumber, instructions ও isActive: true যোগ করতে হবে।</div>`}
      </form></div>${loginNotice}`;
}

function renderPlanCard(plan, game) {
  const categoryName = game ? streamPackageName(game) : "ALL SERVICES";
  return `<article class="plan-card"><span class="eyebrow">${escapeHtml(categoryName)} · ${escapeHtml(planDurationLabels[plan.duration] || plan.duration)}</span><h3 class="plan-card-name">${escapeHtml(plan.planName || "Subscription plan")}</h3><h2>${money(plan.price)}</h2><p>${escapeHtml(plan.description || "সম্পূর্ণ সার্ভিস অ্যাক্সেস")}</p><button class="button button-primary full-width" data-subscribe="${escapeHtml(plan.id)}">প্ল্যান কিনুন <span>→</span></button></article>`;
}

function renderPlanCatalog() {
  const plans = state.plans
    .filter((plan) => plan.isActive && planDurations.includes(plan.duration) && (!plan.gameId || games.some((game) => game.id === plan.gameId)))
    .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const activeSubscriptions = state.user ? getActiveSubscriptions() : [];
  const activePlansPanel = state.user
    ? `<section class="panel"><span class="eyebrow">MY ACTIVE PLANS</span><h2>আমার প্ল্যান</h2>${activeSubscriptions.length
        ? `<div class="profile-active-plans">${activeSubscriptions.map((subscription) => {
            const game = games.find((entry) => entry.id === subscription.gameId);
            return `<div><span>${escapeHtml(game?.name || subscription.gameId)}</span><b>${escapeHtml(subscription.planName)}</b><small>${new Date(subscription.expiry).toLocaleString("bn-BD")} পর্যন্ত</small></div>`;
          }).join("")}</div>`
        : `<p>এখনো কোনো active কেনা প্ল্যান নেই।</p>`}</section>`
    : "";
  const pageTitle = renderPageTitle("SUBSCRIPTION PLANS", "Plans", "", serviceVideos.plans);
  return `<main class="page-shell plans-page">${pageTitle}${activePlansPanel}<span class="eyebrow">AVAILABLE PLANS</span>${plans.length ? `<div class="plan-grid">${plans.map((plan) => renderPlanCard(plan, games.find((game) => game.id === plan.gameId))).join("")}</div>` : `<div class="empty-state"><span>✦</span><h3>এখন কোনো কেনার প্ল্যান নেই</h3><p>অ্যাডমিন প্যানেল থেকে active package plan যোগ হলে এখানে দেখা যাবে।</p></div>`}${renderPlanPurchaseModal()}</main>`;
}

function renderSupport() {
  return `<main class="page-shell">${renderPageTitle("SUPPORT", "সাপোর্ট", "Telegram বা ইমেইলে আমাদের সাথে যোগাযোগ করুন।", serviceVideos.support)}<section class="panel"><h2>Telegram সাপোর্ট</h2><a class="button button-primary" href="https://t.me/Gifts_Lys" target="_blank" rel="noopener noreferrer">Telegram-এ যোগাযোগ করুন <span>↗</span></a><h2>Email সাপোর্ট</h2><a class="button button-outline" href="mailto:jhonsmithx90@gmail.com">ইমেইলে যোগাযোগ করুন <span>↗</span></a></section></main>`;
}

function renderMore() {
  return `<main class="page-shell more-page"><section class="panel more-coming-soon">${mediaVideo(serviceVideos.more, "more-coming-soon-video")}<span class="eyebrow">MORE</span><h1>আরও অপশন</h1><p>More options coming soon.</p></section></main>`;
}

function renderProfilePopup() {
  if (!state.user) {
    return `<div class="profile-popover-backdrop" data-profile-dismiss><section class="profile-popover" role="dialog" aria-modal="true" aria-labelledby="profile-popover-title">
      <header class="profile-popover-heading"><div><span class="eyebrow">WELCOME TO ALLVS</span><h2 id="profile-popover-title">আপনার অ্যাকাউন্টে প্রবেশ করুন</h2></div><button type="button" class="profile-popover-close" data-profile-close aria-label="বন্ধ করুন">×</button></header>
      <form class="auth-card profile-auth-card" id="auth-form"><p>লাইভ স্ট্রিম ও application package কিনতে লগ ইন করুন।</p><div class="auth-tabs"><button type="button" class="auth-tab active" data-auth-mode="login">লগ ইন</button><button type="button" class="auth-tab" data-auth-mode="signup">নতুন অ্যাকাউন্ট</button></div><div id="name-field" class="hidden"><label>আপনার নাম<input name="fullName" autocomplete="name" maxlength="100"></label></div><label>ইমেইল<input type="email" name="email" required autocomplete="email"></label><label>পাসওয়ার্ড<input type="password" name="password" required minlength="6" autocomplete="current-password"></label><button type="submit" class="button button-primary full-width" id="auth-submit">লগ ইন করুন <span>→</span></button><div class="form-error" id="auth-error"></div></form>
    </section></div>`;
  }
  const expiryMillis = getLatestSubscriptionExpiry();
  const expiry = expiryMillis ? new Date(expiryMillis).toLocaleString("bn-BD") : "—";
  const subscriptionStatus = expiryMillis > Date.now() ? "Active" : "Inactive";
  const balance = state.profile ? money(Number(state.profile.balance || 0)) : "—";
  const activeSubscriptions = getActiveSubscriptions();
  const subscriptionList = activeSubscriptions.length
    ? `<div class="profile-popover-plans">${activeSubscriptions.map((item) => {
        const game = games.find((entry) => entry.id === item.gameId);
        return `<div><span>${escapeHtml(game?.name || item.gameId)}</span><b>${escapeHtml(item.planName)}</b><small>${new Date(item.expiry).toLocaleString("bn-BD")} পর্যন্ত</small></div>`;
      }).join("")}</div>`
    : `<p>কোনো active plan নেই।</p>`;
  return `<div class="profile-popover-backdrop" data-profile-dismiss><section class="profile-popover" role="dialog" aria-modal="true" aria-labelledby="profile-popover-title">
    <header class="profile-popover-heading"><div><span class="eyebrow">ACCOUNT</span><h2 id="profile-popover-title">${escapeHtml(state.user.displayName || "আমার প্রোফাইল")}</h2><p>${escapeHtml(state.user.email || "")}</p></div><button type="button" class="profile-popover-close" data-profile-close aria-label="বন্ধ করুন">×</button></header>
    <div class="profile-popover-stats"><div><span>Balance</span><b>${balance}</b></div><div><span>Service status</span><b class="${subscriptionStatus === "Active" ? "text-success" : ""}">${subscriptionStatus}</b></div></div>
    <div class="profile-popover-expiry"><span>সর্বশেষ মেয়াদ</span><b>${escapeHtml(expiry)}</b></div>
    <section class="profile-popover-plan-section"><span class="eyebrow">CURRENT PLAN</span>${subscriptionList}</section>
    <footer class="profile-popover-actions"><button type="button" class="button button-outline" data-view="orders">আমার অর্ডার</button><button type="button" class="button button-danger" id="logout-button">লগ আউট</button></footer>
  </section></div>`;
}

function renderOrders() {
  if (!state.user) {
    return `<main class="page-shell orders-page"><header class="orders-heading"><div><span class="eyebrow">YOUR ORDERS</span><h1>আমার অর্ডার</h1><p>নিজের অর্ডার দেখতে লগ ইন করুন।</p></div></header><section class="orders-empty"><span aria-hidden="true">▤</span><h2>অর্ডার দেখতে লগ ইন করুন</h2><p>লগ ইন করলে শুধু আপনার অর্ডারগুলো এখানে দেখানো হবে।</p><button class="button button-primary" data-view="profile">লগ ইন করুন <span>→</span></button></section></main>`;
  }
  const orders = state.payments;
  return `<main class="page-shell orders-page">
    <header class="orders-heading"><div><span class="eyebrow">YOUR ORDERS</span><h1>আমার অর্ডার</h1><p>আপনার অর্ডার ও পেমেন্টের অবস্থা</p></div><span class="orders-count">${orders.length} টি অর্ডার</span></header>
    ${orders.length ? `<section class="orders-list" aria-label="আপনার অর্ডার">${orders.map((order) => {
      const status = String(order.paymentStatus || "");
      const statusKey = status === "Pending" ? "pending" : status === "Approved" ? "approved" : status === "Rejected" ? "rejected" : "unknown";
      const statusLabel = status === "Pending" ? "যাচাই হচ্ছে" : status === "Approved" ? "সম্পন্ন" : status === "Rejected" ? "বাতিল" : "অজানা";
      const orderDate = timestampMillis(order.createdAt)
        ? new Date(timestampMillis(order.createdAt)).toLocaleString("bn-BD")
        : "—";
      const duration = order.duration ? planDurationLabels[order.duration] || order.duration : "";
      return `<article class="order-card">
        <div class="order-card-heading"><div class="order-icon" aria-hidden="true">▤</div><div class="order-name"><span class="eyebrow">SUBSCRIPTION ORDER</span><h2>${escapeHtml(order.selectedPlan || "Service package")}</h2>${duration ? `<small>${escapeHtml(duration)}</small>` : ""}</div><span class="order-status order-status-${statusKey}">${statusLabel}</span></div>
        <div class="order-details">
          <div><span>পরিমাণ</span><b>${order.amount == null ? "—" : money(order.amount)}</b></div>
          <div><span>পেমেন্ট মাধ্যম</span><b>${escapeHtml(order.paymentMethod || "—")}</b></div>
          <div><span>Transaction ID</span><b>${escapeHtml(order.paymentMethod === "Balance" ? "Balance purchase" : order.transactionId || "—")}</b></div>
          <div><span>অর্ডারের সময়</span><b>${escapeHtml(orderDate)}</b></div>
        </div>
      </article>`;
    }).join("")}</section>` : `<section class="orders-empty"><span aria-hidden="true">▤</span><h2>এখনো কোনো অর্ডার নেই</h2><p>আপনার করা অর্ডারগুলো এখানে দেখা যাবে।</p></section>`}
  </main>`;
}

function getGameSettingNumber(name, fallback, min, max) {
  const value = Number(state.settings && state.settings[name]);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function formatGameSettingValue(name, value) {
  if (name === "baseSpeedMultiplier") return `${Number(value).toFixed(1)}×`;
  if (name === "speedBoost" || name === "ballSizeBoost") return `+${Math.round(Number(value) * 100)}%`;
  if (name === "exitGapDegrees") return `${Math.round(Number(value))}°`;
  if (name === "roundDelaySeconds") return `${Math.round(Number(value))}s`;
  return String(value);
}

function renderGameSettings() {
  const settings = state.settings || {};
  const selectedCountryIds = new Set(
    Array.isArray(settings.countryIds) ? settings.countryIds : countries.map((country) => country.id)
  );
  const baseSpeed = getGameSettingNumber("baseSpeedMultiplier", 1.5, 0.5, 3);
  const speedBoost = getGameSettingNumber("speedBoost", 1, 0, 1.5);
  const ballSizeBoost = getGameSettingNumber("ballSizeBoost", 0.2, 0, 0.5);
  const exitGapDegrees = getGameSettingNumber("exitGapDegrees", 46, 24, 90);
  const roundDelaySeconds = getGameSettingNumber("roundDelaySeconds", 4, 1, 12);
  const selectedCount = countries.filter((country) => selectedCountryIds.has(country.id)).length;

  return `<div class="game-settings-toolbar">
    <button class="game-back-button" type="button" data-back-from-game aria-label="ব্যাকে ফিরে যান" title="Back">
      <span aria-hidden="true">←</span> <span>Back</span>
    </button>
    <button class="game-settings-button" type="button" data-toggle-game-settings aria-expanded="${state.settingsOpen}" aria-label="Open settings" title="Settings"><span aria-hidden="true">⚙</span></button>
  </div>
    ${state.settingsOpen ? `<div class="game-settings-backdrop" data-game-settings-backdrop>
      <section class="game-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="game-settings-title" tabindex="-1">
        <header class="game-settings-heading"><div><span class="eyebrow">CUSTOMIZE YOUR GAME</span><h2 id="game-settings-title">Game settings</h2></div><button class="game-settings-close" type="button" data-close-game-settings aria-label="Close settings">×</button></header>
        <form id="game-settings-form">
          <section class="game-settings-section">
            <div class="game-settings-section-heading"><h3>Countries</h3><output data-country-selection-count>${selectedCount} / ${countries.length}</output></div>
            <div class="game-country-presets"><button type="button" data-country-preset="10">First 10</button><button type="button" data-country-preset="20">First 20</button><button type="button" data-country-preset="30">All 30</button></div>
            <input class="game-country-search" type="search" data-country-search placeholder="Search countries" aria-label="Search countries">
            <div class="game-country-picker">${countries.map((country) => `<label class="game-country-option" data-country-name="${escapeHtml(country.name.toLowerCase())}"><input type="checkbox" name="countryIds" value="${country.id}" ${selectedCountryIds.has(country.id) ? "checked" : ""}><span class="game-country-option-flag">${countryFlagMarkup(country.id) || escapeHtml(country.flag)}</span><span>${escapeHtml(country.name)}</span></label>`).join("")}</div>
            <small class="game-settings-hint">Choose at least 2 countries. Changes apply from the next round.</small>
          </section>
          <section class="game-settings-section">
            <h3>Motion and arena</h3>
            <label class="game-setting-range"><span><b>Starting speed</b><output data-range-output="baseSpeedMultiplier">${formatGameSettingValue("baseSpeedMultiplier", baseSpeed)}</output></span><input type="range" name="baseSpeedMultiplier" min="0.5" max="3" step="0.1" value="${baseSpeed}" data-game-setting-range></label>
            <label class="game-setting-range"><span><b>Extra speed as countries drop</b><output data-range-output="speedBoost">${formatGameSettingValue("speedBoost", speedBoost)}</output></span><input type="range" name="speedBoost" min="0" max="1.5" step="0.1" value="${speedBoost}" data-game-setting-range></label>
            <label class="game-setting-range"><span><b>Token size increase</b><output data-range-output="ballSizeBoost">${formatGameSettingValue("ballSizeBoost", ballSizeBoost)}</output></span><input type="range" name="ballSizeBoost" min="0" max="0.5" step="0.05" value="${ballSizeBoost}" data-game-setting-range></label>
            <label class="game-setting-range"><span><b>Exit opening</b><output data-range-output="exitGapDegrees">${formatGameSettingValue("exitGapDegrees", exitGapDegrees)}</output></span><input type="range" name="exitGapDegrees" min="24" max="90" step="2" value="${exitGapDegrees}" data-game-setting-range></label>
            <label class="game-setting-range"><span><b>Delay before next round</b><output data-range-output="roundDelaySeconds">${formatGameSettingValue("roundDelaySeconds", roundDelaySeconds)}</output></span><input type="range" name="roundDelaySeconds" min="1" max="12" step="1" value="${roundDelaySeconds}" data-game-setting-range></label>
          </section>
          <section class="game-settings-section game-settings-audio">
            <span class="game-winner-voice-status">Winner voice announcement is always on.</span>
            <label><input type="checkbox" name="sound" ${settings.sound ? "checked" : ""}><span>Round sound effect</span></label>
          </section>
          <p class="game-settings-error" role="alert" hidden></p>
          <footer class="game-settings-actions"><button class="game-settings-cancel" type="button" data-close-game-settings>Cancel</button><button class="game-settings-save" type="submit">Save settings</button></footer>
        </form>
      </section>
    </div>` : ""}`;
}

function renderGame() {
  const game = state.game;
  if (!game) return renderGames();
  const catalog = game.id === "color-battle" ? battleColors : countries;
  const ranked = [...catalog].sort((a, b) => (state.stats.wins[b.id] || 0) - (state.stats.wins[a.id] || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const topThree = ranked.slice(0, 3);
  const podiumOrder = [topThree[1], topThree[0], topThree[2]].filter(Boolean);
  const droppedFlags = state.arenaWorld?.dropped || [];
  const winner = !state.playing && state.stats.lastWinner
    ? catalog.find((country) => country.id === state.stats.lastWinner)
    : null;
  return `<main class="game-layout neon-arena-page">
    ${renderGameSettings()}
    <section class="neon-podium" aria-label="Top three countries">${podiumOrder.map((country) => {
      const place = topThree.indexOf(country) + 1;
      return `<article class="podium-card podium-place-${place}${country.id === state.stats.lastWinner ? " podium-current-winner" : ""}"><span class="podium-flag">${countryFlagMarkup(country.id) || country.flag}</span><b class="podium-rank">#${place}</b><strong>${escapeHtml(country.name)}</strong><small>WINS ${state.stats.wins[country.id] || 0}</small></article>`;
    }).join("")}</section>
    <section class="neon-arena-panel"><div class="arena-canvas-wrap"><canvas id="arena-canvas" aria-label="Flag-drop arena"></canvas><div id="arena-flag-overlay" class="arena-flag-overlay" aria-hidden="true"></div></div><div id="arena-dropped-tray" class="arena-dropped-tray" data-drop-ids="${droppedFlags.map((ball) => escapeHtml(ball.id)).join(",")}" aria-label="Dropped countries">${renderDroppedFlags(droppedFlags)}</div></section>
    ${winner ? `<section class="game-winner-screen" role="status" aria-live="assertive"><div class="game-winner-card"><span class="game-winner-label">WINNER IS</span><div class="game-winner-flag">${countryFlagMarkup(winner.id) || winner.flag}</div><h1>${escapeHtml(winner.name)}</h1><p>${state.stats.wins[winner.id] || 0} WINS</p><div class="game-winner-actions"><button type="button" class="game-winner-back-btn" data-back-from-game><span aria-hidden="true">←</span> ব্যাকে যান</button></div></div></section>` : ""}
    </main>`;
}

function renderDroppedFlags(dropped) {
  return dropped.map((ball) => `<span class="arena-dropped-chip" role="img" aria-label="Dropped ${escapeHtml(ball.name)}">${countryFlagMarkup(ball.id) || escapeHtml(ball.flag)}</span>`).join("");
}

function syncDroppedTray(world) {
  const tray = document.querySelector("#arena-dropped-tray");
  if (!tray) return;
  const droppedIds = world.dropped.map((ball) => ball.id).join(",");
  if (tray.dataset.dropIds === droppedIds) return;
  tray.innerHTML = renderDroppedFlags(world.dropped);
  tray.dataset.dropIds = droppedIds;
}

function syncArenaFlags(world, canvas) {
  const overlay = document.querySelector("#arena-flag-overlay");
  if (!overlay) return;

  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const sprites = new Map(Array.from(overlay.children, (element) => [element.dataset.flagId, element]));
  const visibleIds = new Set();
  const scale = Math.min(bounds.width / world.width, bounds.height / world.height);

  const positionFlag = (ball, x, y, opacity = 1) => {
    visibleIds.add(ball.id);
    let sprite = sprites.get(ball.id);
    if (!sprite) {
      sprite = document.createElement("span");
      sprite.className = "arena-flag-sprite";
      sprite.dataset.flagId = ball.id;
      overlay.append(sprite);
    }
    sprite.innerHTML = countryFlagMarkup(ball.id) || escapeHtml(ball.flag);
    sprite.style.left = `${x / world.width * 100}%`;
    sprite.style.top = `${y / world.height * 100}%`;
    sprite.style.width = `${ball.radius * 2 * scale}px`;
    sprite.style.height = `${ball.radius * 2 * scale}px`;
    sprite.style.fontSize = `${ball.radius * 1.5 * scale}px`;
    sprite.style.opacity = String(opacity);
  };

  world.balls.forEach((ball) => positionFlag(ball, ball.x, ball.y));
  sprites.forEach((sprite, id) => {
    if (!visibleIds.has(id)) sprite.remove();
  });
}

function renderServiceCategoryOptions(selectedId = "") {
  const isCurrentCategory = games.some((service) => service.id === selectedId);
  const preservedOption = selectedId && !isCurrentCategory
    ? `<option value="${escapeHtml(selectedId)}" selected>Hidden legacy category</option>`
    : selectedId
      ? ""
      : `<option value="" selected>Unassigned (hidden from storefront)</option>`;
  return `${preservedOption}${games.map((service) => `<option value="${service.id}" ${service.id === selectedId ? "selected" : ""}>${escapeHtml(streamPackageName(service))}</option>`).join("")}`;
}

function renderAdmin() {
  const pending = state.adminPayments.filter((payment) => payment.paymentStatus === "Pending");
  return `<main class="page-shell"><div class="page-title"><span class="eyebrow">ADMINISTRATION</span><h1>অ্যাডমিন ড্যাশবোর্ড</h1><p>অ্যাডমিন অনুমতি আপনার Firebase Authentication custom claim থেকে যাচাই হয়।</p></div><section class="panel"><div class="section-heading"><div><span class="eyebrow">PAYMENTS</span><h2>Pending payment requests</h2></div></div>${pending.map((payment) => `<div class="admin-payment"><div><b>${escapeHtml(payment.selectedPlan)}</b><p>${money(payment.amount)} · ${escapeHtml(payment.paymentMethod)} · ${escapeHtml(payment.transactionId)}</p><small>User: ${escapeHtml(payment.userId)}</small></div><div class="admin-actions"><button class="button button-primary" data-payment-action="approve" data-payment-id="${escapeHtml(payment.id)}">Approve</button><button class="button button-danger" data-payment-action="reject" data-payment-id="${escapeHtml(payment.id)}">Reject</button></div></div>`).join("") || "<p>Pending payment নেই।</p>"}</section>
    <section class="panel admin-records"><span class="eyebrow">USERS</span><h2>Recent accounts</h2>${state.users.map((user) => `<div class="payment-row"><div><b>${escapeHtml(user.fullName || user.email || user.userId)}</b><small>${escapeHtml(user.email || user.userId)}</small></div><span class="status ${user.subscriptionStatus === "Active" ? "status-approved" : ""}">${escapeHtml(user.subscriptionStatus || "Inactive")}</span></div>`).join("") || "<p>কোনো অ্যাকাউন্ট পাওয়া যায়নি।</p>"}</section>
    <div class="admin-grid"><form class="panel" id="plan-form"><span class="eyebrow">SERVICE PACKAGES</span><h2>নতুন প্যাকেজ প্ল্যান যোগ করুন</h2><label>প্ল্যানের নাম<input name="planName" required maxlength="80"></label>${renderDurationField()}<label>মূল্য (৳)<input name="price" type="number" min="1" step="1" required></label><label>Package<select name="gameId">${games.map((game) => `<option value="${game.id}">${escapeHtml(streamPackageName(game))}</option>`).join("")}</select></label><label>বিবরণ<input name="description" maxlength="180"></label><button class="button button-primary" type="submit">প্ল্যান যোগ করুন</button></form>
    <form class="panel" id="method-form"><span class="eyebrow">PAYMENT METHODS</span><h2>পেমেন্ট মাধ্যম যোগ করুন</h2><label>মাধ্যমের নাম<input name="methodName" required maxlength="60" placeholder="bKash"></label><label>অ্যাকাউন্ট নম্বর<input name="accountNumber" required maxlength="50"></label><label>পেমেন্ট নির্দেশনা<textarea name="instructions" required maxlength="500"></textarea></label><button class="button button-primary" type="submit">মাধ্যম যোগ করুন</button></form></div>
    <div class="admin-grid"><section class="panel"><span class="eyebrow">PACKAGE MANAGEMENT</span><h2>প্যাকেজ সম্পাদনা</h2>${state.plans.map((plan) => `<form class="admin-edit-form" data-edit-plan="${escapeHtml(plan.id)}"><label>নাম<input name="planName" value="${escapeHtml(plan.planName)}" required></label>${renderDurationField(plan.duration)}<label>মূল্য<input name="price" type="number" min="1" step="1" value="${Number(plan.price)}" required></label><label>Package<select name="gameId">${renderServiceCategoryOptions(plan.gameId)}</select></label><label>বিবরণ<input name="description" value="${escapeHtml(plan.description || "")}"></label><div class="admin-actions"><button class="button button-outline" type="submit">Save package</button><button class="button ${plan.isActive ? "button-danger" : "button-primary"}" type="button" data-toggle-record="subscription_plans" data-record-id="${escapeHtml(plan.id)}" data-active="${String(plan.isActive)}">${plan.isActive ? "Deactivate" : "Activate"}</button></div></form>`).join("") || "<p>কোনো প্যাকেজ নেই।</p>"}</section>
    <section class="panel"><span class="eyebrow">PAYMENT METHOD MANAGEMENT</span><h2>পেমেন্ট মাধ্যম সম্পাদনা</h2>${state.methods.map((method) => `<form class="admin-edit-form" data-edit-method="${escapeHtml(method.id)}"><label>নাম<input name="methodName" value="${escapeHtml(method.methodName)}" required></label><label>অ্যাকাউন্ট<input name="accountNumber" value="${escapeHtml(method.accountNumber)}" required></label><label>নির্দেশনা<textarea name="instructions" required>${escapeHtml(instructionsText(method.instructions))}</textarea></label><div class="admin-actions"><button class="button button-outline" type="submit">Save method</button><button class="button ${method.isActive ? "button-danger" : "button-primary"}" type="button" data-toggle-record="payment_methods" data-record-id="${escapeHtml(method.id)}" data-active="${String(method.isActive)}">${method.isActive ? "Deactivate" : "Activate"}</button></div></form>`).join("") || "<p>কোনো পেমেন্ট মাধ্যম নেই।</p>"}</section></div></main>`;
}

function render() {
  let content = state.view === "home" ? renderHome()
    : state.view === "games" ? renderGames()
      : state.view === "streams" ? renderStreams()
        : state.view === "stream-package" ? renderStreamPackageDetail()
        : state.view === "plan-catalog" ? renderPlanCatalog()
        : state.view === "plans" || state.view === "applications" ? renderPlans()
        : state.view === "orders" ? renderOrders()
          : state.view === "support" ? renderSupport()
            : state.view === "more" ? renderMore()
          : state.view === "game" ? renderGame()
            : state.view === "admin" && state.isAdmin ? renderAdmin()
              : renderHome();
  const footer = state.view === "game" ? "" : `<footer class="footer"><a class="brand" href="#" data-view="home"><img class="brand-logo" src="${brandLogo}" alt=""><span>allvs<span class="brand-dot">.</span></span></a><span>© ${new Date().getFullYear()} Allvs · Live Stream & Applications</span><nav class="footer-links" aria-label="Company information"><a href="./privacy-policy.html">Privacy Policy</a><a href="./terms-and-conditions.html">Terms &amp; Conditions</a><a href="./about-us.html">About Us</a><a href="./contact-us.html">Contact Us</a><a href="./faq.html">FAQ</a></nav>${state.isAdmin ? `<button class="text-button" data-view="admin">Admin</button>` : ""}</footer>`;
  app.innerHTML = `${renderHeader()}${state.message ? `<div class="toast toast-${state.messageType}" role="status">${escapeHtml(state.message)}</div>` : ""}${content}${state.profileOpen ? renderProfilePopup() : ""}
    <nav class="mobile-nav">${navLink("home", "Home", "⌂")}${navLink("streams", "Stream", "📡")}${navLink("applications", "Apps", "▣")}${navLink("orders", "Orders", "▤")}${state.isAdmin ? navLink("admin", "Admin", "⚙") : ""}</nav>${footer}`;
  document.body.classList.toggle("game-stream-mode", state.view === "game");
  bindDynamicContent();
}

async function loadAccountData(user) {
  if (!user) {
    state.profile = null;
    state.payments = [];
    state.adminPayments = [];
    state.users = [];
    state.isAdmin = false;
    return true;
  }
  try {
    state.payments = [];
    state.adminPayments = [];
    state.users = [];
    const token = await user.getIdTokenResult();
    state.isAdmin = token.claims.admin === true;
    const profileRef = doc(db, "users", user.uid);
    const profileSnapshot = await getDoc(profileRef);
    state.profile = profileSnapshot.exists() ? profileSnapshot.data() : null;
    if (state.profile && !Object.prototype.hasOwnProperty.call(state.profile, "balance")) {
      await updateDoc(profileRef, { balance: 0 });
      state.profile = { ...state.profile, balance: 0 };
    }
    const [paymentSnapshot, adminPaymentSnapshot] = await Promise.all([
      getDocs(query(collection(db, "payments"), where("userId", "==", user.uid))),
      state.isAdmin
        ? getDocs(query(collection(db, "payments"), orderBy("createdAt", "desc"), limit(100)))
        : Promise.resolve(null)
    ]);
    state.payments = paymentSnapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt));
    state.adminPayments = adminPaymentSnapshot
      ? adminPaymentSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
      : [];
    state.users = state.isAdmin
      ? (await getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(50)))).docs.map((item) => item.data())
      : [];
    return true;
  } catch (error) {
    console.error("Could not load account data:", error);
    state.message = "অ্যাকাউন্টের তথ্য লোড করা যায়নি। Firebase Rules ও configuration যাচাই করুন।";
    state.messageType = "error";
    return false;
  }
}

async function loadCatalog() {
  try {
    const [planSnapshot, methodSnapshot] = await Promise.all([
      state.isAdmin ? getDocs(collection(db, "subscription_plans")) : getDocs(query(collection(db, "subscription_plans"), where("isActive", "==", true))),
      state.isAdmin ? getDocs(collection(db, "payment_methods")) : getDocs(query(collection(db, "payment_methods"), where("isActive", "==", true)))
    ]);
    state.plans = planSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    state.methods = methodSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    return true;
  } catch (error) {
    console.error("Could not load subscription catalog:", error);
    state.message = "প্ল্যান বা পেমেন্ট মাধ্যম লোড হয়নি। Firestore Rules ও ডেটা যাচাই করুন।";
    state.messageType = "error";
    return false;
  }
}

function stopRealtimeListeners(listeners) {
  listeners.forEach((unsubscribe) => {
    if (typeof unsubscribe === "function") unsubscribe();
  });
  listeners.length = 0;
}

function subscribeCatalogRealtime(isAdmin = state.isAdmin) {
  stopRealtimeListeners(unsubscribeCatalogListeners);

  const plansRef = isAdmin
    ? collection(db, "subscription_plans")
    : query(collection(db, "subscription_plans"), where("isActive", "==", true));
  const methodsRef = isAdmin
    ? collection(db, "payment_methods")
    : query(collection(db, "payment_methods"), where("isActive", "==", true));

  unsubscribeCatalogListeners.push(onSnapshot(plansRef, (snapshot) => {
    state.plans = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
    render();
  }, (error) => {
    console.error("Could not sync subscription plans:", error);
    state.message = "প্ল্যানের realtime sync চালু হয়নি। Firestore Rules ও configuration যাচাই করুন।";
    state.messageType = "error";
    render();
  }));

  unsubscribeCatalogListeners.push(onSnapshot(methodsRef, (snapshot) => {
    state.methods = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
    render();
  }, (error) => {
    console.error("Could not sync payment methods:", error);
    state.message = "পেমেন্ট মাধ্যমের realtime sync চালু হয়নি। Firestore Rules যাচাই করুন।";
    state.messageType = "error";
    render();
  }));
}

async function subscribeAccountRealtime(user) {
  stopRealtimeListeners(unsubscribeAccountListeners);

  if (!user) {
    state.profile = null;
    state.payments = [];
    state.adminPayments = [];
    state.users = [];
    state.isAdmin = false;
    subscribeCatalogRealtime(false);
    return;
  }

  const token = await user.getIdTokenResult();
  state.isAdmin = token.claims.admin === true;

  unsubscribeAccountListeners.push(onSnapshot(doc(db, "users", user.uid), (snapshot) => {
    state.profile = snapshot.exists() ? snapshot.data() : null;
    if (state.profile && !Object.prototype.hasOwnProperty.call(state.profile, "balance")) {
      updateDoc(doc(db, "users", user.uid), { balance: 0 }).catch((error) => {
        console.error("Could not initialize missing balance:", error);
      });
    }
    render();
  }, (error) => {
    console.error("Could not sync user profile:", error);
  }));

  unsubscribeAccountListeners.push(onSnapshot(
    query(collection(db, "payments"), where("userId", "==", user.uid)),
    (snapshot) => {
      state.payments = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt));
      render();
    },
    (error) => console.error("Could not sync payment history:", error)
  ));

  if (state.isAdmin) {
    unsubscribeAccountListeners.push(onSnapshot(
      query(collection(db, "payments"), orderBy("createdAt", "desc"), limit(100)),
      (snapshot) => {
        state.adminPayments = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
        render();
      },
      (error) => console.error("Could not sync admin payments:", error)
    ));
    unsubscribeAccountListeners.push(onSnapshot(
      query(collection(db, "users"), orderBy("createdAt", "desc"), limit(50)),
      (snapshot) => {
        state.users = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
        render();
      },
      (error) => console.error("Could not sync users:", error)
    ));
  } else {
    state.adminPayments = [];
    state.users = [];
  }

  subscribeCatalogRealtime(state.isAdmin);
}

async function openGame(game) {
  state.selectedGame = game;
  if (!state.user) {
    state.authReturnView = state.view;
    state.profileOpen = true;
    render();
    notify("গেম খেলতে আগে লগ ইন করুন।");
    return;
  }
  try {
    const accountLoaded = await loadAccountData(state.user);
    if (!accountLoaded) {
      notify("Subscription যাচাই করা যায়নি। পরে আবার চেষ্টা করুন।", "error");
      return;
    }
    if (getGameSubscriptionExpiry(game.id) <= Date.now()) {
      state.view = "plan-catalog";
      render();
      notify("এই গেমের সক্রিয় সাবস্ক্রিপশন নেই।");
      return;
    }
    state.gameReturnView = state.view && state.view !== "game" ? state.view : (game.serviceType === "stream" ? "streams" : "home");
    state.game = game;
    state.gameExpiry = getGameSubscriptionExpiry(game.id);
    state.settings = await getGameSettings(game.id);
    state.settingsOpen = false;
    const savedStats = await getGameStats(game.id);
    state.stats = {
      completedRounds: 0,
      wins: {},
      history: [],
      drops: [],
      ...savedStats,
      wins: savedStats.wins || {},
      history: Array.isArray(savedStats.history) ? savedStats.history : [],
      drops: Array.isArray(savedStats.drops) ? savedStats.drops : []
    };
    state.sessionRounds = 0;
    state.gameSessionId += 1;
    state.view = "game";
    startArenaRound();
    refreshServerLeaderboard(game.id, state.user);
    state.leaderboardTimer = window.setInterval(() => {
      if (state.view === "game" && state.game?.id === game.id) refreshServerLeaderboard(game.id, state.user);
    }, 15000);
  } catch (error) {
    console.error("Game access check failed:", error);
    notify("সাবস্ক্রিপশন যাচাই করা যায়নি। পরে আবার চেষ্টা করুন।", "error");
  }
}

function startArenaRound() {
  if (!state.game || state.view !== "game") return;
  state.roundTimer = null;
  if (state.gameExpiry <= Date.now()) {
    stopGame();
    state.view = "plan-catalog";
    render();
    notify("আপনার subscription-এর মেয়াদ শেষ হয়েছে।", "error");
    return;
  }

  try {
    state.arenaWorld = createFlagArena(state.settings.countryIds, state.game.id, 700, 700, Math.random, state.settings);
    state.roundResultSaved = false;
    state.arenaRoundId = crypto.randomUUID();
    state.lastFrameTime = 0;
    state.playing = true;
    render();
    const canvas = document.querySelector("#arena-canvas");
    if (!canvas) throw new Error("The flag arena canvas could not be initialized.");

    const animate = (timestamp) => {
      if (!state.playing || !state.arenaWorld || state.view !== "game") return;
      if (state.gameExpiry <= Date.now()) {
        stopGame();
        state.view = "plan-catalog";
        render();
        notify("আপনার subscription-এর মেয়াদ শেষ হয়েছে।", "error");
        return;
      }
      const delta = state.lastFrameTime ? (timestamp - state.lastFrameTime) / 1000 : 1 / 60;
      state.lastFrameTime = timestamp;
      stepFlagArena(state.arenaWorld, delta);
      const currentCanvas = document.querySelector("#arena-canvas");
      if (currentCanvas) {
        drawFlagArena(currentCanvas, state.arenaWorld, timestamp);
        syncArenaFlags(state.arenaWorld, currentCanvas);
        syncDroppedTray(state.arenaWorld);
      }

      if (state.arenaWorld.finished) {
        finishArenaRound(state.arenaWorld.winner);
      } else {
        state.animationFrame = window.requestAnimationFrame(animate);
      }
    };
    state.animationFrame = window.requestAnimationFrame(animate);
  } catch (error) {
    state.playing = false;
    console.error("Could not start the flag arena:", error);
    notify(error.message || "গেম শুরু করা যায়নি।", "error");
  }
}

async function mergeServerLeaderboard(leaderboard, gameId) {
  if (!state.stats || state.game?.id !== gameId) return;
  let changed = false;
  Object.entries(leaderboard.wins || {}).forEach(([countryId, wins]) => {
    const serverWins = Number(wins || 0);
    if (serverWins > Number(state.stats.wins[countryId] || 0)) {
      state.stats.wins[countryId] = serverWins;
      changed = true;
    }
  });
  const totalRounds = Number(leaderboard.totalRounds || 0);
  if (totalRounds > state.stats.completedRounds) {
    state.stats.completedRounds = totalRounds;
    changed = true;
  }
  if (leaderboard.currentWinnerId && leaderboard.currentWinnerId !== state.stats.lastWinner) {
    state.stats.lastWinner = leaderboard.currentWinnerId;
    changed = true;
  }
  if (!changed) return;
  await saveGameStats(gameId, state.stats);
  if (state.view === "game") render();
}

async function submitGameRound(userId, result) {
  await enqueueGameRound(userId, result);
  const recordRound = httpsCallable(functions, "recordGameRound");
  const response = await recordRound(result);
  await removePendingGameRound(userId, result.gameId, result.roundId);
  return response.data;
}

async function refreshServerLeaderboard(gameId, user) {
  try {
    const pendingRounds = await getPendingGameRounds(user.uid, gameId);
    for (const round of pendingRounds) {
      try {
        const leaderboard = await submitGameRound(user.uid, round);
        await mergeServerLeaderboard(leaderboard, gameId);
      } catch (error) {
        console.error("Could not sync a pending game result:", error);
        break;
      }
    }
    const loadLeaderboard = httpsCallable(functions, "getGameLeaderboard");
    const response = await loadLeaderboard({ gameId });
    await mergeServerLeaderboard(response.data, gameId);
  } catch (error) {
    console.error("Could not load the server game leaderboard:", error);
  }
}

async function finishArenaRound(winner) {
  if (!state.playing || !state.game || !winner || state.roundResultSaved) return;
  state.roundResultSaved = true;
  state.playing = false;
  const completedWorld = state.arenaWorld;
  const completedGame = state.game;
  const roundId = state.arenaRoundId;
  const userId = state.user.uid;
  const gameSessionId = state.gameSessionId;
  const completedStats = state.stats;
  const playSound = state.settings.sound;
  if (state.animationFrame !== null) window.cancelAnimationFrame(state.animationFrame);
  state.animationFrame = null;
  try {
    const round = completedStats.completedRounds + 1;
    const timestamp = Date.now();
    completedStats.completedRounds += 1;
    completedStats.wins[winner.id] = (completedStats.wins[winner.id] || 0) + 1;
    completedStats.lastWinner = winner.id;
    completedStats.history.unshift({ round, winnerId: winner.id, timestamp });
    completedStats.history = completedStats.history.slice(0, 200);
    if (playSound) playRoundSound();
    render();
    if (state.view === "game" && state.gameSessionId === gameSessionId) announceWinner(winner);
    await saveGameStats(completedGame.id, completedStats);
    if (state.view === "game" && state.game?.id === completedGame.id && state.gameSessionId === gameSessionId) {
      state.roundTimer = window.setTimeout(() => {
        if (state.gameSessionId === gameSessionId) startArenaRound();
      }, Math.max(1, Math.min(12, Number(state.settings.roundDelaySeconds) || 4)) * 1000);
    }
    const result = {
      gameId: completedGame.id,
      roundId,
      participantIds: [...completedWorld.balls, ...completedWorld.dropped].map((ball) => ball.id),
      droppedIds: completedWorld.dropped.map((ball) => ball.id),
      winnerId: winner.id,
      durationMs: Math.round(completedWorld.elapsed)
    };
    submitGameRound(userId, result)
      .then((leaderboard) => mergeServerLeaderboard(leaderboard, result.gameId))
      .catch((error) => console.error("Game result queued for server retry:", error));
  } catch (error) {
    console.error("Could not save the completed game round:", error);
    render();
    notify("রাউন্ড শেষ হয়েছে, কিন্তু ফলাফল সংরক্ষণ করা যায়নি। IndexedDB/browser storage পরীক্ষা করুন।", "error");
  }
}

function announceWinner(winner) {
  if (!("speechSynthesis" in window) || typeof window.SpeechSynthesisUtterance !== "function") {
    console.warn("Winner announcement is unavailable because this browser does not support speech synthesis.");
    if (!speechUnsupportedNotified) {
      speechUnsupportedNotified = true;
      notify("এই ব্রাউজারে voice announcement সমর্থিত নয়।", "error");
    }
    return;
  }

  const utterance = new window.SpeechSynthesisUtterance(`This round winner is ${winner.name}`);
  utterance.lang = "en-US";
  utterance.rate = 0.9;
  utterance.pitch = 1;
  const englishVoice = window.speechSynthesis.getVoices()
    .find((voice) => voice.lang.toLowerCase().startsWith("en"));
  if (englishVoice) utterance.voice = englishVoice;
  utterance.onerror = (event) => {
    if (event.error !== "canceled" && event.error !== "interrupted") {
      console.error("Could not speak the game winner:", event.error);
    }
  };

  try {
    window.speechSynthesis.cancel();
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    console.error("Could not start the winner voice announcement:", error);
  }
}

function unlockWinnerSpeech() {
  if (speechSynthesisUnlocked
    || !("speechSynthesis" in window)
    || typeof window.SpeechSynthesisUtterance !== "function") return;

  try {
    window.speechSynthesis.getVoices();
    const warmup = new window.SpeechSynthesisUtterance("Ready");
    warmup.volume = 0;
    warmup.lang = "en-US";
    window.speechSynthesis.speak(warmup);
    window.speechSynthesis.resume();
    speechSynthesisUnlocked = true;
  } catch (error) {
    console.error("Could not prepare mobile winner announcements:", error);
  }
}

function playRoundSound() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  const context = new AudioContextClass();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = 660;
  gain.gain.setValueAtTime(0.08, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.18);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.18);
  oscillator.onended = () => context.close();
}

function bindDynamicContent() {
  document.querySelectorAll("[data-profile-close]").forEach((button) => button.addEventListener("click", () => {
    state.profileOpen = false;
    render();
  }));
  document.querySelectorAll("[data-profile-dismiss]").forEach((backdrop) => backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) {
      state.profileOpen = false;
      render();
    }
  }));
  const settingsToggle = document.querySelector("[data-toggle-game-settings]");
  settingsToggle?.addEventListener("click", () => {
    state.settingsOpen = !state.settingsOpen;
    render();
  });
  const closeGameSettings = () => {
    state.settingsOpen = false;
    render();
  };
  document.querySelectorAll("[data-close-game-settings]").forEach((button) => {
    button.addEventListener("click", closeGameSettings);
  });
  document.querySelector("[data-game-settings-backdrop]")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeGameSettings();
  });
  const settingsForm = document.querySelector("#game-settings-form");
  if (settingsForm) {
    settingsForm.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeGameSettings();
      } else if (event.key === "Enter" && event.target.matches("[data-country-search]")) {
        event.preventDefault();
      }
    });

    const countryInputs = Array.from(settingsForm.querySelectorAll('input[name="countryIds"]'));
    const countryCount = settingsForm.querySelector("[data-country-selection-count]");
    const countryHint = settingsForm.querySelector(".game-settings-hint");
    const saveButton = settingsForm.querySelector(".game-settings-save");
    const updateCountryCount = () => {
      const selectedCount = countryInputs.filter((input) => input.checked).length;
      countryCount.textContent = `${selectedCount} / ${countries.length}`;
      saveButton.disabled = selectedCount < 2;
      countryHint.textContent = selectedCount < 2
        ? "Choose at least 2 countries to start a round."
        : "Changes apply from the next round.";
    };

    countryInputs.forEach((input) => input.addEventListener("change", updateCountryCount));
    document.querySelectorAll("[data-country-preset]").forEach((button) => {
      button.addEventListener("click", () => {
        const selectedIds = new Set(countries.slice(0, Number(button.dataset.countryPreset)).map((country) => country.id));
        countryInputs.forEach((input) => { input.checked = selectedIds.has(input.value); });
        updateCountryCount();
      });
    });
    const countrySearch = settingsForm.querySelector("[data-country-search]");
    countrySearch.addEventListener("input", () => {
      const queryText = countrySearch.value.trim().toLowerCase();
      settingsForm.querySelectorAll(".game-country-option").forEach((option) => {
        option.hidden = !option.dataset.countryName.includes(queryText);
      });
    });
    settingsForm.querySelectorAll("[data-game-setting-range]").forEach((input) => {
      input.addEventListener("input", () => {
        const output = settingsForm.querySelector(`[data-range-output="${input.name}"]`);
        output.textContent = formatGameSettingValue(input.name, input.value);
      });
    });

    settingsForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const errorMessage = settingsForm.querySelector(".game-settings-error");
      const showError = (message) => {
        errorMessage.textContent = message;
        errorMessage.hidden = false;
      };
      const formData = new FormData(settingsForm);
      const countryIds = formData.getAll("countryIds").map(String);
      const allowedCountryIds = new Set(countries.map((country) => country.id));
      const nextSettings = {
        ...state.settings,
        countryIds,
        baseSpeedMultiplier: Number(formData.get("baseSpeedMultiplier")),
        speedBoost: Number(formData.get("speedBoost")),
        ballSizeBoost: Number(formData.get("ballSizeBoost")),
        exitGapDegrees: Number(formData.get("exitGapDegrees")),
        roundDelaySeconds: Number(formData.get("roundDelaySeconds")),
        sound: formData.has("sound")
      };
      if (countryIds.length < 2 || countryIds.some((countryId) => !allowedCountryIds.has(countryId))) {
        showError("Choose at least 2 valid countries.");
        return;
      }
      if (!Number.isFinite(nextSettings.baseSpeedMultiplier) || nextSettings.baseSpeedMultiplier < 0.5 || nextSettings.baseSpeedMultiplier > 3
        || !Number.isFinite(nextSettings.speedBoost) || nextSettings.speedBoost < 0 || nextSettings.speedBoost > 1.5
        || !Number.isFinite(nextSettings.ballSizeBoost) || nextSettings.ballSizeBoost < 0 || nextSettings.ballSizeBoost > 0.5
        || !Number.isFinite(nextSettings.exitGapDegrees) || nextSettings.exitGapDegrees < 24 || nextSettings.exitGapDegrees > 90
        || !Number.isFinite(nextSettings.roundDelaySeconds) || nextSettings.roundDelaySeconds < 1 || nextSettings.roundDelaySeconds > 12) {
        showError("One or more settings are outside the allowed range.");
        return;
      }

      const saveButton = settingsForm.querySelector(".game-settings-save");
      const gameId = state.game?.id;
      const sessionId = state.gameSessionId;
      if (!gameId) return;
      errorMessage.hidden = true;
      saveButton.disabled = true;
      try {
        await saveGameSettings(gameId, nextSettings);
        if (state.view !== "game" || state.game?.id !== gameId || state.gameSessionId !== sessionId) return;
        state.settings = nextSettings;
        state.settingsOpen = false;
        if (!state.playing && state.roundTimer) {
          window.clearTimeout(state.roundTimer);
          state.roundTimer = window.setTimeout(() => {
            if (state.gameSessionId === sessionId) startArenaRound();
          }, nextSettings.roundDelaySeconds * 1000);
        }
        render();
        notify("Settings saved. They will be used in the next round.");
      } catch (error) {
        console.error("Could not save game settings:", error);
        showError("Settings could not be saved. Please try again.");
      } finally {
        saveButton.disabled = false;
      }
    });
  }

  document.querySelectorAll("[data-view]").forEach((element) => {
    element.addEventListener("click", (event) => {
      event.preventDefault();
      const target = event.currentTarget.dataset.view;
      if (target === "admin" && !state.isAdmin) return;
      if (target === "more") {
        notify("Coming soon! এই পেজটি শিগগিরই আসছে।");
        return;
      }
      if (target === "profile") {
        state.authReturnView = state.view;
        state.profileOpen = !state.profileOpen;
        render();
        return;
      }
      state.profileOpen = false;
      stopGame();
      const service = target === "streams"
        ? games.find((item) => item.serviceType === "stream")
        : target === "applications"
          ? games.find((item) => item.serviceType === "applications")
          : null;
      if (service) state.selectedGame = service;
      state.view = target;
      render();
    });
  });
  document.querySelectorAll("[data-game]").forEach((button) => button.addEventListener("click", () => {
    const game = games.find((item) => item.id === button.dataset.game);
    if (game) {
      state.selectedGame = game;
      state.selectedStreamPlanId = "";
      state.view = game.serviceType === "stream" ? "stream-package" : "plans";
      render();
    }
  }));
  document.querySelectorAll("[data-select-stream-plan]").forEach((button) => button.addEventListener("click", () => {
    state.selectedStreamPlanId = button.dataset.selectStreamPlan;
    render();
  }));
  document.querySelectorAll("[data-back-from-game]").forEach((button) => button.addEventListener("click", () => {
    stopGame();
    state.view = state.gameReturnView || (state.game?.serviceType === "stream" ? "streams" : "home");
    render();
  }));
  document.querySelectorAll("[data-play-game]").forEach((button) => button.addEventListener("click", () => {
    const game = games.find((item) => item.id === button.dataset.playGame);
    if (game) {
      unlockWinnerSpeech();
      openGame(game);
    }
  }));
  document.querySelectorAll("[data-subscribe]").forEach((button) => button.addEventListener("click", () => {
    if (!state.user) {
      state.authReturnView = state.view;
      state.profileOpen = true;
      render();
      notify("সাবস্ক্রিপশন নিতে আগে লগ ইন করুন।");
      return;
    }
    state.paymentPlan = state.plans.find((plan) => plan.id === button.dataset.subscribe);
    const planGame = games.find((game) => game.id === state.paymentPlan?.gameId);
    if (planGame) state.selectedGame = planGame;
    state.balancePurchaseRequestId = crypto.randomUUID();
    render();
  }));
  document.querySelectorAll("[data-close-modal]").forEach((element) => element.addEventListener("click", (event) => {
    if (event.target === element || element.classList.contains("modal-close")) {
      state.paymentPlan = null;
      state.balancePurchaseRequestId = "";
      render();
    }
  }));
  document.querySelector("#balance-purchase-button")?.addEventListener("click", async (event) => {
    if (!state.paymentPlan || !state.user || !state.balancePurchaseRequestId) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await purchasePlanWithBalance(state.paymentPlan.id, state.selectedGame.id, state.balancePurchaseRequestId);
      state.paymentPlan = null;
      state.balancePurchaseRequestId = "";
      const accountLoaded = await loadAccountData(state.user);
      state.view = "orders";
      render();
      notify(
        accountLoaded
          ? "Balance থেকে টাকা কেটে subscription চালু হয়েছে।"
          : "কেনা সম্পন্ন হয়েছে, কিন্তু account-এর নতুন তথ্য দেখানো যায়নি। পেজ refresh করুন।",
        accountLoaded ? "success" : "error"
      );
    } catch (error) {
      console.error("Balance plan purchase failed:", error);
      const paymentId = `bal_${state.user.uid}_${state.balancePurchaseRequestId}`;
      const accountLoaded = await loadAccountData(state.user);
      if (accountLoaded && state.profile?.lastBalancePurchaseId === paymentId) {
        state.paymentPlan = null;
        state.balancePurchaseRequestId = "";
        state.view = "orders";
        render();
        notify("Balance থেকে টাকা কেটে subscription চালু হয়েছে।", "success");
      } else {
        notify(
          error.code === "permission-denied"
            ? "Purchase সম্পন্ন হয়নি; আপনার balance কাটা হয়নি। Firestore Rules প্রকাশিত আছে কি না যাচাই করুন।"
            : "Purchase-এর অবস্থা নিশ্চিত করা যায়নি। Balance ও Orders refresh করে দেখে তারপর আবার চেষ্টা করুন।",
          "error"
        );
      }
    }
  });
  const paymentMethodSelect = document.querySelector('[name="paymentMethod"]');
  if (paymentMethodSelect) paymentMethodSelect.addEventListener("change", () => {
    const method = state.methods.find((item) => item.id === paymentMethodSelect.value);
    const instructions = document.querySelector("#payment-instructions");
    if (instructions && method) instructions.innerHTML = renderPaymentMethodDetails(method);
  });
  const paymentForm = document.querySelector("#payment-form");
  if (paymentForm) paymentForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!state.paymentPlan) return;
    const values = new FormData(paymentForm);
    try {
      const submit = httpsCallable(functions, "submitPayment");
      await submit({
        planId: state.paymentPlan.id,
        gameId: state.selectedGame.id,
        paymentMethodId: values.get("paymentMethod"),
        transactionId: String(values.get("transactionId")).trim()
      });
      state.paymentPlan = null;
      await loadAccountData(state.user);
      state.view = "orders";
      notify("পেমেন্ট রিকোয়েস্ট জমা হয়েছে। যাচাই সম্পন্ন হলে অ্যাক্সেস চালু হবে।", "success");
    } catch (error) {
      console.error("Payment request failed:", error);
      notify(callableErrorMessage(error, "পেমেন্ট রিকোয়েস্ট জমা হয়নি।"), "error");
    }
  });
  const authForm = document.querySelector("#auth-form");
  if (authForm) bindAuthForm(authForm);
  document.querySelector("#logout-button")?.addEventListener("click", async () => {
    try {
      await signOut(auth);
      state.profileOpen = false;
      render();
    } catch (error) {
      notify(error.message, "error");
    }
  });
  document.querySelectorAll("[data-auth-mode]").forEach((button) => button.addEventListener("click", () => {
    state.authMode = button.dataset.authMode;
    render();
  }));
  document.querySelectorAll("[data-payment-action]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const decide = httpsCallable(functions, "reviewPayment");
      await decide({ paymentId: button.dataset.paymentId, decision: button.dataset.paymentAction });
      await loadAccountData(state.user);
      render();
      notify("পেমেন্টের সিদ্ধান্ত সংরক্ষিত হয়েছে।", "success");
    } catch (error) {
      console.error("Payment review failed:", error);
      notify(error.message || "পেমেন্ট আপডেট করা যায়নি।", "error");
    }
  }));
  document.querySelectorAll("[data-toggle-record]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await updateDoc(doc(db, button.dataset.toggleRecord, button.dataset.recordId), { isActive: button.dataset.active !== "true" });
      await loadCatalog();
      render();
      notify("সক্রিয় অবস্থা আপডেট হয়েছে।", "success");
    } catch (error) {
      console.error("Could not update catalog status:", error);
      notify(error.message || "সক্রিয় অবস্থা আপডেট করা যায়নি।", "error");
    }
  }));
  document.querySelectorAll("[data-edit-plan]").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    try {
      await updateDoc(doc(db, "subscription_plans", form.dataset.editPlan), {
        planName: String(values.get("planName")).trim(),
        duration: String(values.get("duration")).trim(),
        price: Number(values.get("price")),
        gameId: values.get("gameId"),
        description: String(values.get("description")).trim()
      });
      await loadCatalog();
      render();
      notify("প্ল্যান আপডেট হয়েছে।", "success");
    } catch (error) {
      console.error("Could not update plan:", error);
      notify(error.message || "প্ল্যান আপডেট করা যায়নি।", "error");
    }
  }));
  document.querySelectorAll("[data-edit-method]").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    try {
      await updateDoc(doc(db, "payment_methods", form.dataset.editMethod), {
        methodName: String(values.get("methodName")).trim(),
        accountNumber: String(values.get("accountNumber")).trim(),
        instructions: String(values.get("instructions")).trim()
      });
      await loadCatalog();
      render();
      notify("পেমেন্ট মাধ্যম আপডেট হয়েছে।", "success");
    } catch (error) {
      console.error("Could not update payment method:", error);
      notify(error.message || "পেমেন্ট মাধ্যম আপডেট করা যায়নি।", "error");
    }
  }));
  document.querySelector("#plan-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    try {
      await addDoc(collection(db, "subscription_plans"), {
        planName: String(values.get("planName")).trim(),
        duration: String(values.get("duration")).trim(),
        price: Number(values.get("price")),
        gameId: values.get("gameId"),
        isActive: true,
        description: String(values.get("description")).trim(),
        displayOrder: Date.now()
      });
      const catalogLoaded = await loadCatalog();
      render();
      notify(
        catalogLoaded
          ? "নতুন প্ল্যান যোগ হয়েছে।"
          : "প্ল্যানটি সংরক্ষিত হয়েছে, কিন্তু তালিকা রিফ্রেশ হয়নি। আবার যোগ করার আগে পেজ রিলোড করুন।",
        catalogLoaded ? "success" : "error"
      );
    } catch (error) {
      console.error("Could not create plan:", error);
      notify(
        error.code === "permission-denied"
          ? "প্ল্যান তৈরি হয়নি। Admin অনুমতি যাচাই করুন এবং 15d হলে সর্বশেষ Firestore Rules deploy করুন।"
          : error.message || "প্ল্যান যোগ করা যায়নি।",
        "error"
      );
    }
  });
  document.querySelector("#method-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    try {
      await addDoc(collection(db, "payment_methods"), {
        methodName: String(values.get("methodName")).trim(),
        accountNumber: String(values.get("accountNumber")).trim(),
        instructions: String(values.get("instructions")).trim(),
        logo: "",
        isActive: true,
        displayOrder: Date.now()
      });
      await loadCatalog();
      render();
      notify("পেমেন্ট মাধ্যম যোগ হয়েছে।", "success");
    } catch (error) {
      console.error("Could not create payment method:", error);
      notify(error.message || "পেমেন্ট মাধ্যম যোগ করা যায়নি।", "error");
    }
  });
}

async function bindAuthForm(form) {
  const mode = state.authMode || "login";
  const nameField = document.querySelector("#name-field");
  if (nameField) nameField.classList.toggle("hidden", mode !== "signup");
  const fullNameInput = form.querySelector('[name="fullName"]');
  if (fullNameInput) fullNameInput.required = mode === "signup";
  const submitButton = document.querySelector("#auth-submit");
  if (submitButton) submitButton.innerHTML = mode === "signup" ? "অ্যাকাউন্ট তৈরি করুন <span>→</span>" : "লগ ইন করুন <span>→</span>";
  document.querySelectorAll("[data-auth-mode]").forEach((button) => button.classList.toggle("active", button.dataset.authMode === mode));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const errorBox = document.querySelector("#auth-error");
    if (submitButton) submitButton.disabled = true;
    let credential;
    try {
      if (mode === "signup") {
        credential = await createUserWithEmailAndPassword(auth, values.get("email"), values.get("password"));
        const fullName = String(values.get("fullName")).trim();
        if (fullName) await updateProfile(credential.user, { displayName: fullName });
      } else {
        credential = await signInWithEmailAndPassword(auth, values.get("email"), values.get("password"));
      }
    } catch (error) {
      const authErrors = {
        "auth/email-already-in-use": "এই ইমেইলে অ্যাকাউন্ট আগে থেকেই আছে—লগ ইন করুন।",
        "auth/weak-password": "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।",
        "auth/invalid-email": "সঠিক ইমেইল ঠিকানা লিখুন।",
        "auth/operation-not-allowed": "Firebase Console-এ Email/Password sign-in চালু করুন।",
        "auth/invalid-credential": "ইমেইল বা পাসওয়ার্ড সঠিক নয়।"
      };
      if (errorBox) errorBox.textContent = authErrors[error.code] || error.message;
      if (submitButton) submitButton.disabled = false;
      return;
    }

    state.user = credential.user;
    state.view = state.authReturnView;
    state.profileOpen = false;
    state.authReturnView = "home";
    render();

    try {
      await ensureUserProfile(credential.user);
      await loadAccountData(auth.currentUser);
      render();
    } catch (error) {
      console.error("Authentication succeeded, but the Firestore user profile could not be saved:", error);
      state.profileOpen = true;
      notify(
        mode === "signup"
          ? "Firebase Authentication-এ account তৈরি হয়েছে, কিন্তু Firestore profile তৈরি হয়নি। Firestore Rules deploy হয়েছে কি না যাচাই করুন।"
          : "লগ ইন হয়েছে, কিন্তু Firestore profile তৈরি/লোড করা যায়নি। Firestore Rules যাচাই করুন।",
        "error"
      );
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

function stopGame() {
  state.gameSessionId += 1;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (state.roundTimer) window.clearTimeout(state.roundTimer);
  if (state.leaderboardTimer) window.clearInterval(state.leaderboardTimer);
  if (state.animationFrame !== null) window.cancelAnimationFrame(state.animationFrame);
  state.roundTimer = null;
  state.leaderboardTimer = null;
  state.animationFrame = null;
  state.playing = false;
  state.arenaWorld = null;
  state.gameExpiry = 0;
}

window.addEventListener("online", () => {
  if (state.user && state.game) refreshServerLeaderboard(state.game.id, state.user);
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (state.profileOpen) {
      state.profileOpen = false;
      render();
      return;
    }
    if (state.settingsOpen) {
      state.settingsOpen = false;
      render();
      return;
    }
    if (state.view === "game") {
      stopGame();
      state.view = state.gameReturnView || (state.game?.serviceType === "stream" ? "streams" : "home");
      render();
      return;
    }
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user && state.view === "game") {
    stopGame();
    state.game = null;
    state.view = "home";
  }
  state.user = user;
  let profileError = "";
  if (user) {
    try {
      await ensureUserProfile(user);
    } catch (error) {
      console.error("Could not ensure the Firestore user profile:", error);
      profileError = error.code === "permission-denied"
        ? "Firestore profile তৈরির অনুমতি নেই। সর্বশেষ Firestore Rules deploy করুন।"
        : "Firestore profile তৈরি হয়নি। Firestore connection ও configuration যাচাই করুন।";
    }
  }
  await subscribeAccountRealtime(user);
  if (profileError) {
    state.message = profileError;
    state.messageType = "error";
  }
  render();
});

state.authMode = "login";
state.view = "home";
render();
subscribeCatalogRealtime(false);
