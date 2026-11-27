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
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "./firebase.js";
import { battleColors, countries, games } from "./countries.js";
import { chooseWinner, getParticipants } from "./game-engine.js";
import { getGameSettings, getGameStats, saveGameSettings, saveGameStats } from "./local-game-store.js";

const serviceVideos = {
  applications: new URL("./service-application.mp4", import.meta.url).href,
  stream: new URL("./service-stream.mp4", import.meta.url).href,
  orders: new URL("./service-orders.mp4", import.meta.url).href,
  user: new URL("./user.mp4", import.meta.url).href,
  support: new URL("./service-support.mp4", import.meta.url).href,
  more: new URL("./service-more.mp4", import.meta.url).href
};

const app = document.querySelector("#app");
const state = {
  user: null,
  profile: null,
  plans: [],
  methods: [],
  payments: [],
  users: [],
  isAdmin: false,
  view: "home",
  selectedGame: games[0],
  paymentPlan: null,
  balancePurchaseRequestId: "",
  game: null,
  settings: null,
  stats: null,
  playing: false,
  roundTimer: null,
  durationTimer: null,
  sessionRounds: 0,
  message: "",
  messageType: "info"
};

const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const money = (amount) => `৳${Number(amount).toLocaleString("en-BD")}`;
const planDurations = ["1h", "2h", "1d", "2d", "1w", "2w", "3w", "1m", "2m", "3m", "4m", "1y", "2y"];
const planDurationPattern = `(${planDurations.join("|")})`;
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
  return `<label>মেয়াদ (1h, 1d, 1w, 1m, 1y)<input name="duration" value="${escapeHtml(value)}" required maxlength="2" pattern="${planDurationPattern}" placeholder="1h" title="Supported: 1h, 2h, 1d, 2d, 1w, 2w, 3w, 1m–4m, 1y, 2y"></label>`;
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
        startedAt: serverTimestamp(),
        purchaseId: paymentId
      }
    };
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
  const displayName = state.user ? (state.user.displayName || state.user.email) : "লগ ইন";
  const mobileLabel = state.user ? "Account" : "Log In";
  return `
    <header class="topbar">
      <a class="brand" href="#" data-view="home"><img class="brand-logo" src="${brandLogo}" alt=""><span>allvs<span class="brand-dot">.</span></span></a>
      <div class="top-actions">
        <button class="profile-button" data-view="profile"><span class="avatar">${state.user ? escapeHtml((state.user.displayName || state.user.email || "U").slice(0, 1).toUpperCase()) : "♙"}</span><span class="desktop-profile-label">${escapeHtml(displayName)}</span><span class="mobile-profile-label">${mobileLabel}</span></button>
      </div>
    </header>`;
}

function renderHome() {
  return `
    <main class="home-page">
      <section class="hero">
        <iframe class="hero-video" src="https://www.youtube-nocookie.com/embed/YxJjFjP0crs?rel=0&amp;playsinline=1" title="Patar Bashori | Coke Studio Bangla | Season 4 | Ishaan x Sunidhi | Adit Rahman" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
      </section>
      <div class="home-announcement"><span class="announcement-icon" aria-hidden="true"><span>📢</span><b>NOTICE</b></span><div class="announcement-marquee"><div class="announcement-track"><div class="announcement-content"><span>Stream content ও application sales আলাদা পেজে সাজানো হয়েছে।</span><a href="https://wa.me/8801872974029" target="_blank" rel="noopener noreferrer">WhatsApp: 01872974029</a></div><div class="announcement-content" aria-hidden="true"><span>Stream content ও application sales আলাদা পেজে সাজানো হয়েছে।</span><span>WhatsApp: 01872974029</span></div></div></div></div>
      <section class="quick-access" aria-label="Main menu">
        <button class="quick-link" data-view="streams">${mediaVideo(serviceVideos.stream, "quick-link-video")}<small>Stream</small></button>
        <button class="quick-link" data-view="applications">${mediaVideo(serviceVideos.applications, "quick-link-video")}<small>Applications</small></button>
        <button class="quick-link" data-view="profile">${mediaVideo(serviceVideos.orders, "quick-link-video")}<small>Orders</small></button>
        <button class="quick-link" data-view="support">${mediaVideo(serviceVideos.support, "quick-link-video")}<small>Support</small></button>
        <button class="quick-link" data-view="more">${mediaVideo(serviceVideos.more, "quick-link-video")}<small>More...</small></button>
      </section>
      <section class="section-block home-stream-section">
        <div class="section-heading"><div><span class="eyebrow">LIVE STREAM</span><h2>লাইভ স্ট্রিম প্যাকেজ</h2></div><button class="text-button" data-view="streams">সব দেখুন <span>→</span></button></div>
        ${renderHomeStreamPlans()}
      </section>
    </main>`;
}

function renderHomeStreamPlans() {
    const streamGame = games.find((game) => game.serviceType === "stream");
    if (!streamGame) throw new Error("Live Stream category is not configured.");
    const plans = state.plans
      .filter((plan) => plan.isActive && plan.gameId === streamGame.id && planDurations.includes(plan.duration))
      .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));

    if (!plans.length) {
      return `<div class="empty-state compact"><p>এখনো কোনো Live Stream package যোগ করা হয়নি।</p></div>`;
    }

    return `<div class="home-stream-carousel" role="region" aria-label="Live Stream packages" tabindex="0">${plans.map((plan) => `
      <article class="home-stream-card">
        <div class="home-stream-art"><span class="live-badge"><i></i> LIVE STREAM</span><span class="home-stream-play" aria-hidden="true">▶</span></div>
        <div class="home-stream-card-body">
          <span class="eyebrow">${escapeHtml(plan.duration)}</span>
          <h3>${escapeHtml(plan.planName || "Live Stream")}</h3>
          <p>${escapeHtml(plan.description || "লাইভ স্ট্রিম দেখার অ্যাক্সেস প্যাকেজ।")}</p>
          <div class="home-stream-card-footer"><strong>${money(plan.price)}</strong><button class="card-play" data-subscribe="${escapeHtml(plan.id)}">প্যাকেজ নিন</button></div>
        </div>
      </article>`).join("")}</div>`;
}

function serviceCategoryGrid(items) {
  return `<div class="game-grid service-category-grid">${items.map((service, index) => `
    <article class="game-card">
      <div class="game-cover cover-${index + 1}">${mediaVideo(serviceVideos[service.serviceType], "service-category-video")}<span class="live-badge"><i></i> ${escapeHtml(service.category)}</span><span class="cover-number">0${index + 1}</span></div>
      <div class="game-card-body"><span class="eyebrow">${escapeHtml(service.category)}</span><h3>${escapeHtml(service.name)}</h3><p>${escapeHtml(service.description)}</p><div class="card-footer"><button class="card-play" data-view="${service.serviceType === "stream" ? "streams" : "applications"}">দেখুন</button></div></div>
    </article>`).join("")}</div>`;
}

function renderGames() {
  return `<main class="page-shell"><div class="page-title"><span class="eyebrow">SALES CATEGORIES</span><h1>Stream ও Applications</h1><p>লাইভ স্ট্রিম এবং বিক্রির application আলাদা করে দেখুন।</p></div>${serviceCategoryGrid(games)}</main>`;
}

function renderDemoLiveStreams() {
  const demos = ["01", "02", "03", "04", "05"];
  return `<section class="demo-stream-section" aria-labelledby="demo-stream-heading">
    <div class="section-heading"><div><span class="eyebrow">DEMO CONTENT</span><h2 id="demo-stream-heading">Demo Live Streams</h2></div></div>
    <div class="demo-stream-grid">${demos.map((number) => `
      <article class="demo-stream-card">
        <div class="demo-stream-card-top"><span class="demo-stream-badge">DEMO</span><span class="demo-stream-number">${number}</span></div>
        <span class="demo-stream-icon" aria-hidden="true">📡</span>
        <h3>Live Stream Demo ${number}</h3>
        <p>ডেমো কার্ড — এখানে এখনো কোনো live video বা কেনার প্যাকেজ যুক্ত নেই।</p>
      </article>`).join("")}
    </div>
  </section>`;
}

function renderPlans() {
  const game = state.selectedGame;
  const plans = state.plans.filter((plan) => plan.isActive && plan.gameId === game.id && planDurations.includes(plan.duration)).sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const methods = state.methods.filter((method) => method.isActive).sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const availableBalance = Number(state.profile?.balance || 0);
  const balanceCanCoverPlan = state.paymentPlan && availableBalance >= Number(state.paymentPlan.price);
  return `<main class="page-shell plans-page">${renderPageTitle("SERVICE PACKAGES", game.name, "", serviceVideos[game.serviceType])}
    ${plans.length ? `<div class="plan-grid">${plans.map((plan) => `<article class="plan-card"><span class="eyebrow">${escapeHtml(plan.duration)}</span><h2>${money(plan.price)}</h2><p>${escapeHtml(plan.description || "সম্পূর্ণ সার্ভিস অ্যাক্সেস")}</p><button class="button button-primary full-width" data-subscribe="${escapeHtml(plan.id)}">প্যাকেজ কিনুন <span>→</span></button></article>`).join("")}</div>` : `<div class="empty-state"><span>✦</span><h3>এখনো কোনো প্যাকেজ নেই</h3><p>${game.serviceType === "stream" ? "নিচের ডেমো কার্ডগুলো শুধু নমুনা; আসল প্যাকেজ Admin থেকে যোগ করতে হবে।" : "অ্যাডমিন প্যানেল থেকে এই সার্ভিসের জন্য প্যাকেজ যোগ করুন।"}</p></div>`}
    ${game.serviceType === "stream" ? renderDemoLiveStreams() : ""}
    ${state.paymentPlan ? `<div class="modal-backdrop" data-close-modal><form class="modal-card" id="payment-form"><button type="button" class="modal-close" data-close-modal aria-label="বন্ধ করুন">×</button><span class="eyebrow">PAYMENT OPTIONS</span><h2>পেমেন্ট পদ্ধতি বেছে নিন</h2><p>নির্বাচিত প্ল্যান: <b>${escapeHtml(state.paymentPlan.duration)} — ${money(state.paymentPlan.price)}</b></p>
      <section class="balance-purchase"><div><small>আপনার balance</small><strong>${money(availableBalance)}</strong></div><button class="button button-primary full-width" type="button" id="balance-purchase-button" ${balanceCanCoverPlan ? "" : "disabled"}>Balance দিয়ে কিনুন — ${money(state.paymentPlan.price)}</button>${balanceCanCoverPlan ? "" : `<small>Balance পর্যাপ্ত নয়। Transaction ID payment option ব্যবহার করুন।</small>`}</section>
      <p class="payment-choice-separator">অথবা transaction ID দিয়ে পেমেন্ট করুন</p>
      ${methods.length ? `<label>পেমেন্ট মাধ্যম<select name="paymentMethod" required>${methods.map((method) => `<option value="${escapeHtml(method.id)}">${escapeHtml(method.methodName)}</option>`).join("")}</select></label><div class="payment-instructions" id="payment-instructions">${renderPaymentMethodDetails(methods[0])}</div><label>Transaction ID<input name="transactionId" required minlength="4" maxlength="100" autocomplete="off" placeholder="আপনার ট্রানজ্যাকশন আইডি"></label><button class="button button-primary full-width" type="submit">পেমেন্ট রিকোয়েস্ট পাঠান</button><small>রিকোয়েস্টটি Pending থাকবে, যতক্ষণ না অ্যাডমিন পেমেন্ট যাচাই করেন।</small>` : `<div class="empty-state compact">কোনো Active payment method নেই। অ্যাডমিনকে Firestore-এর <b>payment_methods</b>-এ সঠিক methodName, accountNumber, instructions ও isActive: true যোগ করতে হবে।</div>`}
      </form></div>` : ""}
    ${!state.user ? `<div class="notice">পেমেন্ট রিকোয়েস্টের আগে <button class="inline-button" data-view="profile">লগ ইন করুন</button>।</div>` : ""}
  </main>`;
}

function renderSupport() {
  return `<main class="page-shell">${renderPageTitle("SUPPORT", "সাপোর্ট", "WhatsApp-এ আমাদের সাথে যোগাযোগ করুন: 01872974029", serviceVideos.support)}<section class="panel"><h2>WhatsApp সাপোর্ট</h2><p>সাহায্যের জন্য WhatsApp-এ মেসেজ করুন: <b>01872974029</b></p><a class="button button-primary" href="https://wa.me/8801872974029" target="_blank" rel="noopener noreferrer">WhatsApp-এ মেসেজ করুন <span>↗</span></a></section><section class="panel"><h2>আপনার অর্ডার খুঁজছেন?</h2><p>অর্ডার ও পেমেন্টের অবস্থা আপনার অ্যাকাউন্টে দেখুন।</p><button class="button button-primary" data-view="profile">অর্ডার দেখুন <span>→</span></button></section></main>`;
}

function renderMore() {
  return `<main class="page-shell more-page"><section class="panel more-coming-soon">${mediaVideo(serviceVideos.more, "more-coming-soon-video")}<span class="eyebrow">MORE</span><h1>আরও অপশন</h1><p>More options coming soon.</p></section></main>`;
}

function renderProfile() {
  if (!state.user) {
    return `<main class="page-shell auth-layout"><form class="auth-card" id="auth-form">${mediaVideo(serviceVideos.user, "auth-video")}<span class="eyebrow">WELCOME TO ALLVS</span><h1>আপনার অ্যাকাউন্টে প্রবেশ করুন</h1><p>লাইভ স্ট্রিম ও application package কিনতে লগ ইন করুন।</p><div class="auth-tabs"><button type="button" class="auth-tab active" data-auth-mode="login">লগ ইন</button><button type="button" class="auth-tab" data-auth-mode="signup">নতুন অ্যাকাউন্ট</button></div><div id="name-field" class="hidden"><label>আপনার নাম<input name="fullName" autocomplete="name" maxlength="100"></label></div><label>ইমেইল<input type="email" name="email" required autocomplete="email"></label><label>পাসওয়ার্ড<input type="password" name="password" required minlength="6" autocomplete="current-password"></label><button type="submit" class="button button-primary full-width" id="auth-submit">লগ ইন করুন <span>→</span></button><div class="form-error" id="auth-error"></div></form></main>`;
  }
  const expiryMillis = getLatestSubscriptionExpiry();
  const expiry = expiryMillis ? new Date(expiryMillis).toLocaleString("bn-BD") : "—";
  const subscriptionStatus = expiryMillis > Date.now() ? "Active" : "Inactive";
  const balance = state.profile ? money(Number(state.profile.balance || 0)) : "—";
  return `<main class="page-shell">${renderPageTitle("YOUR ACCOUNT", `স্বাগতম, ${state.user.displayName || state.user.email}`, "আপনার balance, সার্ভিস অ্যাক্সেস ও অর্ডারের অবস্থা।", serviceVideos.user)}<div class="profile-grid"><section class="panel"><span class="eyebrow">ACCOUNT</span><h2>${escapeHtml(state.user.email)}</h2><p>Balance: <b class="text-success">${balance}</b></p><p>Service status: <b class="${subscriptionStatus === "Active" ? "text-success" : ""}">${subscriptionStatus}</b></p><p>সর্বশেষ মেয়াদ: ${escapeHtml(expiry)}</p><button class="button button-outline" id="logout-button">লগ আউট</button></section><section class="panel"><span class="eyebrow">YOUR ORDERS</span><h2>অর্ডার ও পেমেন্ট</h2>${state.payments.length ? `<div class="payment-list">${state.payments.map((payment) => `<div class="payment-row"><div><b>${escapeHtml(payment.selectedPlan || "Service package")}</b><small>${escapeHtml(payment.paymentMethod === "Balance" ? "Balance purchase" : payment.transactionId || "")}</small></div><span class="status status-${String(payment.paymentStatus || "").toLowerCase()}">${escapeHtml(payment.paymentStatus)}</span></div>`).join("")}</div>` : `<p>এখনো কোনো অর্ডার নেই।</p>`}</section></div></main>`;
}

function renderGame() {
  const game = state.game;
  if (!game) return renderGames();
  const contestants = getParticipants(game.id, state.settings?.countryIds || []);
  const ranked = [...contestants].sort((a, b) => (state.stats.wins[b.id] || 0) - (state.stats.wins[a.id] || 0) || a.name.localeCompare(b.name)).slice(0, 3);
  const currentWinner = contestants.find((contestant) => contestant.id === state.stats.lastWinner);
  const stageFlags = contestants.map((contestant, index) => `<div class="arena-flag" style="--delay:${index * 70}ms"><span>${contestant.flag}</span><small>${escapeHtml(contestant.name)}</small></div>`).join("");
  return `<main class="game-layout">
    <div class="game-toolbar"><button class="text-button" data-view="games">← গেম তালিকায় ফিরুন</button><button class="icon-button" id="fullscreen-button" title="Fullscreen">⛶</button></div>
    <div class="game-heading"><div><span class="eyebrow"><i class="live-dot"></i> LOCAL GAME ENGINE</span><h1>${escapeHtml(game.name)}</h1></div><span class="game-status"><i class="${state.playing ? "live-dot" : ""}"></i>${state.playing ? "ROUND RUNNING" : "PAUSED"}</span></div>
    <div class="game-columns"><section class="arena panel" id="arena"><div class="arena-top"><span>ROUND <b>${state.sessionRounds + 1}</b></span><span class="arena-live"><i class="live-dot"></i> LIVE</span></div><div class="arena-stage ${escapeHtml(state.settings.style)}" data-theme="${escapeHtml(state.settings.theme)}">${stageFlags || `<p>সেটিংসে অন্তত দুটি অংশগ্রহণকারী নির্বাচন করুন।</p>`}<div class="winner-overlay ${state.settings.announceWinner && state.stats.lastWinner ? "visible" : ""}" id="winner-overlay"><span>ROUND WINNER</span><strong>${currentWinner ? `${currentWinner.flag} ${escapeHtml(currentWinner.name)}` : ""}</strong></div></div><div class="arena-controls"><button class="button ${state.playing ? "button-outline" : "button-primary"}" id="play-button">${state.playing ? "Ⅱ Pause" : "▶ Play Now"}</button><button class="button button-outline" id="restart-button">↻ Restart</button><button class="icon-button" id="sound-button" title="Sound">${state.settings.sound ? "♫" : "♩×"}</button></div></section>
      <aside class="game-sidebar"><section class="panel stat-panel"><span class="eyebrow">GAME STATS</span><div class="total-stat"><b>${state.stats.completedRounds}</b><span>সম্পন্ন রাউন্ড</span></div><div class="current-winner"><span>সর্বশেষ বিজয়ী</span><b>${currentWinner ? `${currentWinner.flag} ${escapeHtml(currentWinner.name)}` : "এখনো নেই"}</b></div><div class="current-winner"><span>সর্বাধিক জয়</span><b>${ranked[0] && (state.stats.wins[ranked[0].id] || 0) ? `${ranked[0].flag} ${escapeHtml(ranked[0].name)}` : "এখনো নেই"}</b></div></section>
      <section class="panel leaderboard"><span class="eyebrow">TOP COUNTRIES</span>${ranked.map((country, index) => `<div class="leader-row"><span class="rank rank-${index + 1}">${index + 1}</span><span class="leader-flag">${country.flag}</span><span class="leader-name">${escapeHtml(country.name)}</span><b>${state.stats.wins[country.id] || 0}</b></div>`).join("")}</section></aside>
    </div>
    <div class="game-bottom">    <section class="panel country-stats"><div class="section-heading"><div><span class="eyebrow">COUNTRY WINS</span><h2>দেশভিত্তিক পরিসংখ্যান</h2></div><button class="text-button" id="settings-toggle">⚙ সেটিংস</button></div><div class="country-wins">${contestants.map((contestant) => `<span>${contestant.flag} ${escapeHtml(contestant.name)} <b>${state.stats.wins[contestant.id] || 0}</b></span>`).join("")}</div></section>
    <section class="panel settings-panel ${state.settingsOpen ? "open" : ""}" id="settings-panel"><div class="section-heading"><div><span class="eyebrow">GAME SETTINGS</span><h2>গেম কাস্টমাইজ করুন</h2></div><button class="text-button" id="select-all">সব নির্বাচন</button></div><label>অংশগ্রহণকারী ${game.id === "color-battle" ? "রং" : "দেশ"} <select id="country-select" multiple size="7">${(game.id === "color-battle" ? battleColors : countries).map((contestant) => `<option value="${contestant.id}" ${state.settings.countryIds.includes(contestant.id) ? "selected" : ""}>${contestant.flag} ${escapeHtml(contestant.name)}</option>`).join("")}</select></label><div class="settings-grid"><label>গেমের গতি<select id="speed-select"><option value="0.6" ${state.settings.speed === 0.6 ? "selected" : ""}>ধীর</option><option value="1" ${state.settings.speed === 1 ? "selected" : ""}>স্বাভাবিক</option><option value="1.6" ${state.settings.speed === 1.6 ? "selected" : ""}>দ্রুত</option></select></label><label>ব্যাকগ্রাউন্ড<select id="theme-select"><option value="midnight">Midnight</option><option value="ocean" ${state.settings.theme === "ocean" ? "selected" : ""}>Ocean</option><option value="sunset" ${state.settings.theme === "sunset" ? "selected" : ""}>Sunset</option></select></label><label>অ্যানিমেশন<select id="style-select"><option value="float">Float</option><option value="wave" ${state.settings.style === "wave" ? "selected" : ""}>Wave</option></select></label><label>রাউন্ড সীমা<select id="round-limit"><option value="0">Unlimited</option><option value="10" ${state.settings.roundLimit === 10 ? "selected" : ""}>10 rounds</option><option value="25" ${state.settings.roundLimit === 25 ? "selected" : ""}>25 rounds</option><option value="50" ${state.settings.roundLimit === 50 ? "selected" : ""}>50 rounds</option></select></label><label>সময় সীমা<select id="duration-limit"><option value="0">Unlimited</option><option value="5" ${state.settings.durationMinutes === 5 ? "selected" : ""}>5 minutes</option><option value="15" ${state.settings.durationMinutes === 15 ? "selected" : ""}>15 minutes</option><option value="30" ${state.settings.durationMinutes === 30 ? "selected" : ""}>30 minutes</option><option value="60" ${state.settings.durationMinutes === 60 ? "selected" : ""}>60 minutes</option></select></label><label class="check-label"><input type="checkbox" id="auto-next" ${state.settings.automatic ? "checked" : ""}> স্বয়ংক্রিয় পরের রাউন্ড</label><label class="check-label"><input type="checkbox" id="announce-winner" ${state.settings.announceWinner ? "checked" : ""}> বিজয়ী ঘোষণা</label><label class="check-label"><input type="checkbox" id="sound-setting" ${state.settings.sound ? "checked" : ""}> সাউন্ড ইফেক্ট</label></div><p class="local-note">এই পরিসংখ্যান শুধু এই ডিভাইসে IndexedDB-তে থাকে; ব্রাউজারের ডেটা মুছলে হারিয়ে যেতে পারে। এগুলো Firestore-এ পাঠানো হয় না।</p></section></div>
    </main>`;
}

function renderServiceCategoryOptions(selectedId = "") {
  const isCurrentCategory = games.some((service) => service.id === selectedId);
  const preservedOption = selectedId && !isCurrentCategory
    ? `<option value="${escapeHtml(selectedId)}" selected>Hidden legacy category</option>`
    : selectedId
      ? ""
      : `<option value="" selected>Unassigned (hidden from storefront)</option>`;
  return `${preservedOption}${games.map((service) => `<option value="${service.id}" ${service.id === selectedId ? "selected" : ""}>${escapeHtml(service.name)}</option>`).join("")}`;
}

function renderAdmin() {
  const pending = state.payments.filter((payment) => payment.paymentStatus === "Pending");
  return `<main class="page-shell"><div class="page-title"><span class="eyebrow">ADMINISTRATION</span><h1>অ্যাডমিন ড্যাশবোর্ড</h1><p>অ্যাডমিন অনুমতি আপনার Firebase Authentication custom claim থেকে যাচাই হয়।</p></div><section class="panel"><div class="section-heading"><div><span class="eyebrow">PAYMENTS</span><h2>Pending payment requests</h2></div></div>${pending.map((payment) => `<div class="admin-payment"><div><b>${escapeHtml(payment.selectedPlan)}</b><p>${money(payment.amount)} · ${escapeHtml(payment.paymentMethod)} · ${escapeHtml(payment.transactionId)}</p><small>User: ${escapeHtml(payment.userId)}</small></div><div class="admin-actions"><button class="button button-primary" data-payment-action="approve" data-payment-id="${escapeHtml(payment.id)}">Approve</button><button class="button button-danger" data-payment-action="reject" data-payment-id="${escapeHtml(payment.id)}">Reject</button></div></div>`).join("") || "<p>Pending payment নেই।</p>"}</section>
    <section class="panel admin-records"><span class="eyebrow">USERS</span><h2>Recent accounts</h2>${state.users.map((user) => `<div class="payment-row"><div><b>${escapeHtml(user.fullName || user.email || user.userId)}</b><small>${escapeHtml(user.email || user.userId)}</small></div><span class="status ${user.subscriptionStatus === "Active" ? "status-approved" : ""}">${escapeHtml(user.subscriptionStatus || "Inactive")}</span></div>`).join("") || "<p>কোনো অ্যাকাউন্ট পাওয়া যায়নি।</p>"}</section>
    <div class="admin-grid"><form class="panel" id="plan-form"><span class="eyebrow">SERVICE PACKAGES</span><h2>নতুন প্যাকেজ যোগ করুন</h2><label>প্যাকেজের নাম<input name="planName" required maxlength="80"></label>${renderDurationField()}<label>মূল্য (৳)<input name="price" type="number" min="1" step="1" required></label><label>Service category<select name="gameId">${games.map((game) => `<option value="${game.id}">${escapeHtml(game.name)}</option>`).join("")}</select></label><label>বিবরণ<input name="description" maxlength="180"></label><button class="button button-primary" type="submit">প্যাকেজ যোগ করুন</button></form>
    <form class="panel" id="method-form"><span class="eyebrow">PAYMENT METHODS</span><h2>পেমেন্ট মাধ্যম যোগ করুন</h2><label>মাধ্যমের নাম<input name="methodName" required maxlength="60" placeholder="bKash"></label><label>অ্যাকাউন্ট নম্বর<input name="accountNumber" required maxlength="50"></label><label>পেমেন্ট নির্দেশনা<textarea name="instructions" required maxlength="500"></textarea></label><button class="button button-primary" type="submit">মাধ্যম যোগ করুন</button></form></div>
    <div class="admin-grid"><section class="panel"><span class="eyebrow">PACKAGE MANAGEMENT</span><h2>প্যাকেজ সম্পাদনা</h2>${state.plans.map((plan) => `<form class="admin-edit-form" data-edit-plan="${escapeHtml(plan.id)}"><label>নাম<input name="planName" value="${escapeHtml(plan.planName)}" required></label>${renderDurationField(plan.duration)}<label>মূল্য<input name="price" type="number" min="1" step="1" value="${Number(plan.price)}" required></label><label>Service category<select name="gameId">${renderServiceCategoryOptions(plan.gameId)}</select></label><label>বিবরণ<input name="description" value="${escapeHtml(plan.description || "")}"></label><div class="admin-actions"><button class="button button-outline" type="submit">Save package</button><button class="button ${plan.isActive ? "button-danger" : "button-primary"}" type="button" data-toggle-record="subscription_plans" data-record-id="${escapeHtml(plan.id)}" data-active="${String(plan.isActive)}">${plan.isActive ? "Deactivate" : "Activate"}</button></div></form>`).join("") || "<p>কোনো প্যাকেজ নেই।</p>"}</section>
    <section class="panel"><span class="eyebrow">PAYMENT METHOD MANAGEMENT</span><h2>পেমেন্ট মাধ্যম সম্পাদনা</h2>${state.methods.map((method) => `<form class="admin-edit-form" data-edit-method="${escapeHtml(method.id)}"><label>নাম<input name="methodName" value="${escapeHtml(method.methodName)}" required></label><label>অ্যাকাউন্ট<input name="accountNumber" value="${escapeHtml(method.accountNumber)}" required></label><label>নির্দেশনা<textarea name="instructions" required>${escapeHtml(instructionsText(method.instructions))}</textarea></label><div class="admin-actions"><button class="button button-outline" type="submit">Save method</button><button class="button ${method.isActive ? "button-danger" : "button-primary"}" type="button" data-toggle-record="payment_methods" data-record-id="${escapeHtml(method.id)}" data-active="${String(method.isActive)}">${method.isActive ? "Deactivate" : "Activate"}</button></div></form>`).join("") || "<p>কোনো পেমেন্ট মাধ্যম নেই।</p>"}</section></div></main>`;
}

function render() {
  let content = state.view === "home" ? renderHome()
    : state.view === "games" ? renderGames()
      : state.view === "plans" || state.view === "streams" || state.view === "applications" ? renderPlans()
        : state.view === "profile" ? renderProfile()
          : state.view === "support" ? renderSupport()
            : state.view === "more" ? renderMore()
          : state.view === "game" ? renderGame()
            : state.view === "admin" && state.isAdmin ? renderAdmin()
              : renderHome();
  app.innerHTML = `${renderHeader()}${state.message ? `<div class="toast toast-${state.messageType}" role="status">${escapeHtml(state.message)}</div>` : ""}${content}
    <nav class="mobile-nav">${navLink("home", "Home", "⌂")}${navLink("streams", "Stream", "📡")}${navLink("applications", "Apps", "▣")}${navLink("profile", "Orders", "♙")}${state.isAdmin ? navLink("admin", "Admin", "⚙") : ""}</nav>
    <footer class="footer"><a class="brand" href="#" data-view="home"><img class="brand-logo" src="${brandLogo}" alt=""><span>allvs<span class="brand-dot">.</span></span></a><span>© ${new Date().getFullYear()} Allvs · Live Stream & Applications</span><span>আপনার অর্ডার ও প্যাকেজ অ্যাকাউন্ট থেকে পরিচালনা করুন।</span><nav class="footer-links" aria-label="Company information"><a href="./privacy-policy.html">Privacy Policy</a><a href="./terms-and-conditions.html">Terms &amp; Conditions</a><a href="./about-us.html">About Us</a><a href="./contact-us.html">Contact Us</a><a href="./faq.html">FAQ</a></nav>${state.isAdmin ? `<button class="text-button" data-view="admin">Admin</button>` : ""}</footer>`;
  bindDynamicContent();
}

async function loadAccountData(user) {
  if (!user) {
    state.profile = null;
    state.payments = [];
    state.users = [];
    state.isAdmin = false;
    return true;
  }
  try {
    const token = await user.getIdTokenResult();
    state.isAdmin = token.claims.admin === true;
    const profileRef = doc(db, "users", user.uid);
    const profileSnapshot = await getDoc(profileRef);
    state.profile = profileSnapshot.exists() ? profileSnapshot.data() : null;
    if (state.profile && !Object.prototype.hasOwnProperty.call(state.profile, "balance")) {
      await updateDoc(profileRef, { balance: 0 });
      state.profile = { ...state.profile, balance: 0 };
    }
    const paymentQuery = state.isAdmin
      ? query(collection(db, "payments"), orderBy("createdAt", "desc"), limit(100))
      : query(collection(db, "payments"), where("userId", "==", user.uid));
    const paymentSnapshot = await getDocs(paymentQuery);
    state.payments = paymentSnapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt));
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
  } catch (error) {
    console.error("Could not load subscription catalog:", error);
    state.message = "প্ল্যান বা পেমেন্ট মাধ্যম লোড হয়নি। Firestore Rules ও ডেটা যাচাই করুন।";
    state.messageType = "error";
  }
}

async function openGame(game) {
  state.selectedGame = game;
  if (!state.user) {
    state.view = "profile";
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
      state.view = "plans";
      render();
      notify("এই গেমের সক্রিয় সাবস্ক্রিপশন নেই।");
      return;
    }
    state.game = game;
    state.settings = await getGameSettings(game.id);
    state.stats = await getGameStats(game.id);
    state.sessionRounds = 0;
    state.view = "game";
    render();
  } catch (error) {
    console.error("Game access check failed:", error);
    notify("সাবস্ক্রিপশন যাচাই করা যায়নি। পরে আবার চেষ্টা করুন।", "error");
  }
}

async function finishRound() {
  if (!state.playing || !state.game) return;
  try {
    const winner = chooseWinner(state.settings.countryIds, state.game.id);
    state.sessionRounds += 1;
    state.stats.completedRounds += 1;
    state.stats.wins[winner.id] = (state.stats.wins[winner.id] || 0) + 1;
    state.stats.lastWinner = winner.id;
    state.stats.history.unshift({ round: state.stats.completedRounds, winnerId: winner.id, timestamp: Date.now() });
    state.stats.history = state.stats.history.slice(0, 200);
    await saveGameStats(state.game.id, state.stats);
    if (state.settings.sound) playRoundSound();
    if (state.settings.roundLimit && state.sessionRounds >= state.settings.roundLimit) {
      state.playing = false;
      state.sessionRounds = 0;
      window.clearTimeout(state.durationTimer);
      state.durationTimer = null;
      render();
      notify("নির্ধারিত রাউন্ড শেষ হয়েছে।");
      return;
    }
    render();
    if (state.settings.automatic) {
      state.roundTimer = window.setTimeout(finishRound, 3000 / state.settings.speed);
    } else {
      state.playing = false;
      render();
    }
  } catch (error) {
    state.playing = false;
    console.error("Game round failed:", error);
    notify(error.message || "রাউন্ড চালানো যায়নি।", "error");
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
  document.querySelectorAll("[data-view]").forEach((element) => {
    element.addEventListener("click", (event) => {
      event.preventDefault();
      const target = event.currentTarget.dataset.view;
      if (target === "admin" && !state.isAdmin) return;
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
      state.view = "plans";
      render();
    }
  }));
  document.querySelectorAll("[data-play-game]").forEach((button) => button.addEventListener("click", () => {
    const game = games.find((item) => item.id === button.dataset.playGame);
    if (game) openGame(game);
  }));
  document.querySelectorAll("[data-subscribe]").forEach((button) => button.addEventListener("click", () => {
    if (!state.user) {
      state.view = "profile";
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
      state.view = "profile";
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
        state.view = "profile";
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
      state.view = "profile";
      notify("পেমেন্ট রিকোয়েস্ট জমা হয়েছে। যাচাই সম্পন্ন হলে অ্যাক্সেস চালু হবে।", "success");
    } catch (error) {
      console.error("Payment request failed:", error);
      notify(callableErrorMessage(error, "পেমেন্ট রিকোয়েস্ট জমা হয়নি।"), "error");
    }
  });
  const authForm = document.querySelector("#auth-form");
  if (authForm) bindAuthForm(authForm);
  document.querySelector("#logout-button")?.addEventListener("click", () => signOut(auth).catch((error) => notify(error.message, "error")));
  document.querySelectorAll("[data-auth-mode]").forEach((button) => button.addEventListener("click", () => {
    state.authMode = button.dataset.authMode;
    render();
  }));
  document.querySelector("#play-button")?.addEventListener("click", () => {
    state.playing = !state.playing;
    if (state.playing) {
      state.roundTimer = window.setTimeout(finishRound, 2500 / state.settings.speed);
      if (state.settings.durationMinutes) {
        state.durationTimer = window.setTimeout(() => {
          stopGame();
          render();
          notify("গেমের নির্ধারিত সময় শেষ হয়েছে।");
        }, state.settings.durationMinutes * 60 * 1000);
      }
    } else {
      window.clearTimeout(state.roundTimer);
      window.clearTimeout(state.durationTimer);
    }
    render();
  });
  document.querySelector("#restart-button")?.addEventListener("click", async () => {
    stopGame();
    state.sessionRounds = 0;
    state.stats = { completedRounds: 0, wins: {}, history: [] };
    await saveGameStats(state.game.id, state.stats);
    render();
  });
  document.querySelector("#sound-button")?.addEventListener("click", async () => {
    state.settings.sound = !state.settings.sound;
    await saveGameSettings(state.game.id, state.settings);
    render();
  });
  document.querySelector("#settings-toggle")?.addEventListener("click", () => {
    state.settingsOpen = !state.settingsOpen;
    render();
    document.querySelector("#settings-panel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  document.querySelector("#select-all")?.addEventListener("click", async () => {
    state.settings.countryIds = (state.game.id === "color-battle" ? battleColors : countries).map((participant) => participant.id);
    await saveGameSettings(state.game.id, state.settings);
    render();
  });
  document.querySelector("#country-select")?.addEventListener("change", async (event) => {
    const selectedIds = [...event.target.selectedOptions].map((option) => option.value);
    if (selectedIds.length < 2) {
      notify("খেলার জন্য কমপক্ষে দুটি অংশগ্রহণকারী নির্বাচন করুন।", "error");
      render();
      return;
    }
    state.settings.countryIds = selectedIds;
    await saveGameSettings(state.game.id, state.settings);
    render();
  });
  document.querySelector("#speed-select")?.addEventListener("change", async (event) => {
    state.settings.speed = Number(event.target.value);
    await saveGameSettings(state.game.id, state.settings);
  });
  document.querySelector("#theme-select")?.addEventListener("change", async (event) => {
    state.settings.theme = event.target.value;
    await saveGameSettings(state.game.id, state.settings);
    render();
  });
  document.querySelector("#auto-next")?.addEventListener("change", async (event) => {
    state.settings.automatic = event.target.checked;
    await saveGameSettings(state.game.id, state.settings);
  });
  document.querySelector("#style-select")?.addEventListener("change", async (event) => {
    state.settings.style = event.target.value;
    await saveGameSettings(state.game.id, state.settings);
    render();
  });
  document.querySelector("#round-limit")?.addEventListener("change", async (event) => {
    state.settings.roundLimit = Number(event.target.value);
    await saveGameSettings(state.game.id, state.settings);
  });
  document.querySelector("#duration-limit")?.addEventListener("change", async (event) => {
    state.settings.durationMinutes = Number(event.target.value);
    await saveGameSettings(state.game.id, state.settings);
  });
  document.querySelector("#announce-winner")?.addEventListener("change", async (event) => {
    state.settings.announceWinner = event.target.checked;
    await saveGameSettings(state.game.id, state.settings);
    render();
  });
  document.querySelector("#sound-setting")?.addEventListener("change", async (event) => {
    state.settings.sound = event.target.checked;
    await saveGameSettings(state.game.id, state.settings);
    render();
  });
  document.querySelector("#fullscreen-button")?.addEventListener("click", () => {
    const arena = document.querySelector("#arena");
    if (document.fullscreenElement) document.exitFullscreen();
    else arena?.requestFullscreen?.();
  });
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
      await loadCatalog();
      render();
      notify("নতুন প্ল্যান যোগ হয়েছে।", "success");
    } catch (error) {
      console.error("Could not create plan:", error);
      notify(error.message || "প্ল্যান যোগ করা যায়নি।", "error");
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

    try {
      await ensureUserProfile(credential.user);
      await loadAccountData(auth.currentUser);
      state.view = "profile";
      render();
    } catch (error) {
      console.error("Authentication succeeded, but the Firestore user profile could not be saved:", error);
      state.view = "profile";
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
  if (state.roundTimer) window.clearTimeout(state.roundTimer);
  if (state.durationTimer) window.clearTimeout(state.durationTimer);
  state.roundTimer = null;
  state.durationTimer = null;
  state.playing = false;
}

onAuthStateChanged(auth, async (user) => {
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
  await loadAccountData(user);
  await loadCatalog();
  if (profileError) {
    state.message = profileError;
    state.messageType = "error";
  }
  render();
});

state.authMode = "login";
state.view = "home";
loadCatalog().then(render);
