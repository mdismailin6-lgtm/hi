# Allvs — Stream & Application Sales

Responsive Firebase storefront with separate Live Stream and Application Sales pages, order history, balance purchases, and payment requests.

## Firestore data model

The application uses exactly these four top-level collections:

1. `users/{uid}` — account data, numeric `balance` (created as `0`; clients can change it only through a valid balance purchase), and service subscriptions. `subscriptions` is a map keyed by the existing internal service ID; it is not a collection. No wallet top-up, withdrawal, or winnings system is implemented here.
2. `payment_methods/{methodId}` — public payment instructions only. `instructions` can be a string or an array of lines; known `logo` names map to local images in `src/` (for example `bkash`, `nagad`, and `rocket`). Never put provider credentials or private keys here.
3. `payments/{paymentId}` — payment requests and purchase receipts. Records include `userId`, `paymentMethod`, `transactionId`, `amount`, `selectedPlan`, `paymentStatus`, `createdAt`, and `verifiedAt`; the app also stores plan/game IDs and duration for access checks. Statuses are `Pending`, `Approved`, or `Rejected`. External transaction IDs are SHA-256-derived so the same ID cannot be submitted twice; balance purchases are stored as `Approved` with `paymentMethod: "Balance"`.
4. `subscription_plans/{planId}` — administrator-managed prices, durations, and service access.

## Storefront categories

The storefront exposes only `Live Stream` and `Application Sales`. Their existing internal category IDs are `country-flags-battle` and `country-flags-battle-v2`; active plans are shown only on the matching category page. Unassigned and legacy-category plans are not displayed, and no existing Firestore documents are migrated automatically. WhatsApp support is available at 01872974029.

## Local development

1. Install Node.js 20 or newer and Firebase CLI.
2. Run `npm install` in the project root and `npm install` in `functions`.
3. In Firebase Console, enable Email/Password Authentication and create a Cloud Firestore database.
4. The web SDK configuration is in `src/firebase.js`. Firebase web configuration values identify the project; secure the project with Authentication, Firestore Rules, API restrictions, and App Check as appropriate.
5. To enable the balance purchase flow on Firebase Spark, deploy rules, indexes, and hosting:

   ```powershell
   firebase login
   firebase use allvs-chnh
   firebase deploy --only firestore:rules,firestore:indexes,hosting
   ```

6. Run `npm run dev`. Build production files with `npm run build`.
7. Create an administrator account, then set its `admin: true` custom claim using a trusted server-side Firebase Admin SDK process. Never put service-account keys in this repository or browser code. The admin claim is checked by callable functions and Firestore Rules.
8. Open the Admin page and create active plans and payment methods. Plan durations must use the supported codes: `1h`, `2h`, `1d`, `2d`, `1w`–`3w`, `1m`–`4m`, or `1y`–`2y`. Here `m` means a calendar month, not minutes. Expiry uses the approved payment timestamp; month/year dates are clamped to the last valid day when needed (for example, one month after January 31 expires on the last day of February).

Update any existing plan documents that still use the old text durations (such as `1 Day`) to one of these codes before accepting payment requests for them. Unsupported durations are hidden from customers and rejected by the payment backend and Firestore Rules.

For the Vite preview, run `npm run dev` from the project root and open the URL it prints. Do not open `index.html` as a `file://` URL. The HTML also includes an import map for simple localhost static previews such as VS Code Live Server; that preview needs internet access to load Firebase's browser modules.

Purchases can be made from the user's balance when it covers the full plan price. A Firestore transaction debits the balance, records the approved purchase, and updates the subscription together; Firestore Rules cross-check the receipt against the active plan and balance, so the browser cannot forge a purchase or change the balance alone. This path uses Firestore only and is designed for the Spark plan; publish the updated Firestore Rules before using it. External transaction-ID submission and administrator review use Cloud Functions and are separate from balance purchases; no verified SMS transaction feed or payment-provider verification integration is present in this codebase. Do not treat a user-submitted transaction ID as proof of payment.

## Access and trust boundaries

- `submitPayment`, `reviewPayment`, and `checkGameAccess` are Cloud Functions; balance purchases use a rules-validated Firestore transaction and do not depend on these functions.
- Registration creates a minimal Firestore profile with inactive subscriptions and `balance: 0`; Rules reject client-supplied balances and subscription changes except those paired atomically with a valid balance purchase.
- Clients cannot edit payment decisions or change balances without creating a matching approved balance-purchase receipt in the same transaction.
- Clients can read only active public plans/payment instructions; users can read their own payment requests.
- Admin access requires a Firebase Authentication custom claim set out-of-band.
- The game checks the user's approved purchase records before opening. The game itself is browser code and is entertainment-only; do not use its random outcomes for wagering, cash prizes, or monetary rewards.
- Firebase App Check and production domain/API-key restrictions should be configured in Firebase Console before public launch.

## Storefront behavior

Stream and Application Sales have independent plan listings, filtered by their existing category IDs. Orders open the account's payment history. Support and More are storefront pages; WhatsApp support is available at 01872974029. No additional Firestore collections are used.

## Company and policy pages

The site includes separate responsive pages for Privacy Policy, Terms & Conditions, About Us, Contact Us, and FAQ. These pages are included as Vite build entries and linked from the storefront footer. Contact support through WhatsApp at 01872974029.
