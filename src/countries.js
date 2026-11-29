export const countries = [
  { id: "US", name: "United States", flag: "🇺🇸" },
  { id: "CA", name: "Canada", flag: "🇨🇦" },
  { id: "NO", name: "Norway", flag: "🇳🇴" },
  { id: "CH", name: "Switzerland", flag: "🇨🇭" },
  { id: "DK", name: "Denmark", flag: "🇩🇰" },
  { id: "GB", name: "United Kingdom", flag: "🇬🇧" },
  { id: "SE", name: "Sweden", flag: "🇸🇪" },
  { id: "DE", name: "Germany", flag: "🇩🇪" },
  { id: "NL", name: "Netherlands", flag: "🇳🇱" },
  { id: "IE", name: "Ireland", flag: "🇮🇪" },
  { id: "LU", name: "Luxembourg", flag: "🇱🇺" },
  { id: "AT", name: "Austria", flag: "🇦🇹" },
  { id: "BE", name: "Belgium", flag: "🇧🇪" },
  { id: "FI", name: "Finland", flag: "🇫🇮" },
  { id: "IS", name: "Iceland", flag: "🇮🇸" },
  { id: "FR", name: "France", flag: "🇫🇷" },
  { id: "IT", name: "Italy", flag: "🇮🇹" },
  { id: "ES", name: "Spain", flag: "🇪🇸" },
  { id: "PT", name: "Portugal", flag: "🇵🇹" },
  { id: "CZ", name: "Czechia", flag: "🇨🇿" },
  { id: "SI", name: "Slovenia", flag: "🇸🇮" },
  { id: "EE", name: "Estonia", flag: "🇪🇪" },
  { id: "LT", name: "Lithuania", flag: "🇱🇹" },
  { id: "LV", name: "Latvia", flag: "🇱🇻" },
  { id: "SK", name: "Slovakia", flag: "🇸🇰" },
  { id: "PL", name: "Poland", flag: "🇵🇱" },
  { id: "GR", name: "Greece", flag: "🇬🇷" },
  { id: "HU", name: "Hungary", flag: "🇭🇺" },
  { id: "HR", name: "Croatia", flag: "🇭🇷" },
  { id: "CY", name: "Cyprus", flag: "🇨🇾" }
];

export const battleColors = [
  { id: "red", name: "Red", flag: "🔴" },
  { id: "blue", name: "Blue", flag: "🔵" },
  { id: "green", name: "Green", flag: "🟢" },
  { id: "yellow", name: "Yellow", flag: "🟡" },
  { id: "purple", name: "Purple", flag: "🟣" },
  { id: "orange", name: "Orange", flag: "🟠" },
  { id: "white", name: "White", flag: "⚪" },
  { id: "black", name: "Black", flag: "⚫" }
];

export const games = [
  { id: "country-flags-battle", serviceType: "stream", name: "Live Stream", icon: "📡", category: "LIVE STREAM" },
  { id: "country-flags-battle-v2", serviceType: "applications", name: "Application Sales", description: "বিক্রির জন্য উপলব্ধ application-গুলো এখানে দেখানো হবে।", icon: "📱", category: "APPLICATIONS" }
];

export const streamPackages = [
  {
    id: "country-flags-battle",
    name: "Country Flag Live Stream",
    description: "Country Plug-এর Country Flags Battle লাইভ স্ট্রিম অ্যাক্সেস নিতে আপনার পছন্দের মেয়াদের প্যাকেজ বেছে নিন।",
    artwork: new URL("./country-plug-package.png", import.meta.url).href
  }
];
