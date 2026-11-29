const usStripes = Array.from({ length: 13 }, (_, index) =>
  `<rect y="${index * 32 / 13}" width="48" height="${32 / 13}" fill="${index % 2 ? "#fff" : "#b22234"}"/>`
).join("");

const flagShapes = {
  AT: `<rect width="48" height="10.67" fill="#ed2939"/><rect y="10.67" width="48" height="10.66" fill="#fff"/><rect y="21.33" width="48" height="10.67" fill="#ed2939"/>`,
  BE: `<rect width="16" height="32" fill="#000"/><rect x="16" width="16" height="32" fill="#fae042"/><rect x="32" width="16" height="32" fill="#ed2939"/>`,
  CA: `<rect width="48" height="32" fill="#fff"/><rect width="12" height="32" fill="#d80621"/><rect x="36" width="12" height="32" fill="#d80621"/><path d="M24 4l2.2 6.1 5.2-2.6-1.6 6.1 5.8-.5-4 5.3 4.9 1.5-6.1 3.2 1.2 6.6-7.6-4.1-7.6 4.1 1.2-6.6-6.1-3.2 4.9-1.5-4-5.3 5.8.5-1.6-6.1 5.2 2.6z" fill="#d80621"/>`,
  CH: `<rect width="48" height="32" fill="#d52b1e"/><path d="M19 5h10v8h8v8h-8v8H19v-8h-8v-8h8z" fill="#fff"/>`,
  DK: `<rect width="48" height="32" fill="#c8102e"/><path d="M13 0h5v13h30v6H18v13h-5V19H0v-6h13z" fill="#fff"/>`,
  FR: `<rect width="16" height="32" fill="#0055a4"/><rect x="16" width="16" height="32" fill="#fff"/><rect x="32" width="16" height="32" fill="#ef4135"/>`,
  DE: `<rect width="48" height="10.67" fill="#000"/><rect y="10.67" width="48" height="10.66" fill="#dd0000"/><rect y="21.33" width="48" height="10.67" fill="#ffce00"/>`,
  IS: `<rect width="48" height="32" fill="#02529c"/><path d="M13 0h10v10h25v12H23v10H13V22H0V10h13z" fill="#fff"/><path d="M16 0h4v12h28v8H20v12h-4V20H0v-8h16z" fill="#dc1e35"/>`,
  FI: `<rect width="48" height="32" fill="#fff"/><path d="M13 0h6v12h29v8H19v12h-6V20H0v-8h13z" fill="#003580"/>`,
  GB: `<rect width="48" height="32" fill="#012169"/><path d="M0 0L48 32M48 0L0 32" stroke="#fff" stroke-width="7"/><path d="M0 0L48 32M48 0L0 32" stroke="#c8102e" stroke-width="3"/><path d="M24 0v32M0 16h48" stroke="#fff" stroke-width="10"/><path d="M24 0v32M0 16h48" stroke="#c8102e" stroke-width="5"/>`,
  IE: `<rect width="16" height="32" fill="#169b62"/><rect x="16" width="16" height="32" fill="#fff"/><rect x="32" width="16" height="32" fill="#ff883e"/>`,
  IT: `<rect width="16" height="32" fill="#009246"/><rect x="16" width="16" height="32" fill="#f1f2f1"/><rect x="32" width="16" height="32" fill="#ce2b37"/>`,
  ES: `<rect width="48" height="8" fill="#aa151b"/><rect y="8" width="48" height="16" fill="#f1bf00"/><rect y="24" width="48" height="8" fill="#aa151b"/><rect x="14" y="12" width="3" height="8" rx=".5" fill="#aa151b"/>`,
  PT: `<rect width="19" height="32" fill="#046a38"/><rect x="19" width="29" height="32" fill="#da291c"/><circle cx="19" cy="16" r="4.5" fill="#f2c230"/><circle cx="19" cy="16" r="2.2" fill="#da291c"/>`,
  CZ: `<rect width="48" height="16" fill="#fff"/><rect y="16" width="48" height="16" fill="#d7141a"/><path d="M0 0L25 16 0 32Z" fill="#11457e"/>`,
  SI: `<rect width="48" height="10.67" fill="#fff"/><rect y="10.67" width="48" height="10.66" fill="#003da5"/><rect y="21.33" width="48" height="10.67" fill="#ed1c24"/><path d="M5 5l5 2v7l-5-2z" fill="#ed1c24"/>`,
  EE: `<rect width="48" height="10.67" fill="#4891d9"/><rect y="10.67" width="48" height="10.66" fill="#000"/><rect y="21.33" width="48" height="10.67" fill="#fff"/>`,
  LT: `<rect width="48" height="10.67" fill="#fdb913"/><rect y="10.67" width="48" height="10.66" fill="#006a44"/><rect y="21.33" width="48" height="10.67" fill="#c1272d"/>`,
  LV: `<rect width="48" height="12" fill="#9e3039"/><rect y="12" width="48" height="8" fill="#fff"/><rect y="20" width="48" height="12" fill="#9e3039"/>`,
  SK: `<rect width="48" height="10.67" fill="#fff"/><rect y="10.67" width="48" height="10.66" fill="#0b4ea2"/><rect y="21.33" width="48" height="10.67" fill="#ee1c25"/><path d="M10 8l5 2v8l-5-2z" fill="#fff"/><path d="M10 11h5v7l-5-2z" fill="#ed1c24"/>`,
  PL: `<rect width="48" height="16" fill="#fff"/><rect y="16" width="48" height="16" fill="#dc143c"/>`,
  GR: `<rect width="48" height="32" fill="#0d5eaf"/><path d="M0 4h48v4H0zm0 8h48v4H0zm0 8h48v4H0zm0 8h48v4H0z" fill="#fff"/><path d="M0 0h18v18H0z" fill="#0d5eaf"/><path d="M7 0h4v18H7zM0 7h18v4H0z" fill="#fff"/>`,
  HU: `<rect width="48" height="10.67" fill="#ce2939"/><rect y="10.67" width="48" height="10.66" fill="#fff"/><rect y="21.33" width="48" height="10.67" fill="#477050"/>`,
  HR: `<rect width="48" height="10.67" fill="#ff0000"/><rect y="10.67" width="48" height="10.66" fill="#fff"/><rect y="21.33" width="48" height="10.67" fill="#171796"/><path d="M20 10h8v3h-8zm0 4h8v3h-8zm0 4h8v3h-8zm0 4h8v3h-8z" fill="#f5f5f5"/><path d="M20 10h4v3h-4zm4 3h4v4h-4zm-4 4h4v3h-4zm4 3h4v4h-4z" fill="#ed1c24"/>`,
  CY: `<rect width="48" height="32" fill="#fff"/><path d="M22 9c-5 0-8 4-7 8 1 4 7 6 12 3 3-2 5-6 7-8-4 1-7-3-12-3z" fill="#d57800"/><path d="M20 20c-4 1-6 4-7 7m9-7c-1 3-1 5 0 8m2-8c3 2 5 4 6 7" fill="none" stroke="#4f8a10" stroke-width="1"/>`,
  LU: `<rect width="48" height="10.67" fill="#ed2939"/><rect y="10.67" width="48" height="10.66" fill="#fff"/><rect y="21.33" width="48" height="10.67" fill="#00a1de"/>`,
  NL: `<rect width="48" height="10.67" fill="#ae1c28"/><rect y="10.67" width="48" height="10.66" fill="#fff"/><rect y="21.33" width="48" height="10.67" fill="#21468b"/>`,
  NO: `<rect width="48" height="32" fill="#ba0c2f"/><path d="M13 0h10v10h25v12H23v10H13V22H0V10h13z" fill="#fff"/><path d="M16 0h4v12h28v8H20v12h-4V20H0v-8h16z" fill="#00205b"/>`,
  SE: `<rect width="48" height="32" fill="#006aa7"/><path d="M13 0h6v12h29v8H19v12h-6V20H0v-8h13z" fill="#fecc00"/>`,
  US: `${usStripes}<rect width="21" height="17" fill="#3c3b6e"/><g fill="#fff"><circle cx="3" cy="3" r=".8"/><circle cx="8" cy="3" r=".8"/><circle cx="13" cy="3" r=".8"/><circle cx="18" cy="3" r=".8"/><circle cx="5.5" cy="7" r=".8"/><circle cx="10.5" cy="7" r=".8"/><circle cx="15.5" cy="7" r=".8"/><circle cx="3" cy="11" r=".8"/><circle cx="8" cy="11" r=".8"/><circle cx="13" cy="11" r=".8"/><circle cx="18" cy="11" r=".8"/><circle cx="5.5" cy="15" r=".8"/><circle cx="10.5" cy="15" r=".8"/><circle cx="15.5" cy="15" r=".8"/></g>`
};

export function countryFlagMarkup(countryId) {
  const shapes = flagShapes[countryId];
  return shapes
    ? `<svg class="country-flag-art" viewBox="0 0 48 32" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${shapes}</svg>`
    : null;
}
