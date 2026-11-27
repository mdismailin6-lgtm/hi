import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const page = (filename) => fileURLToPath(new URL(filename, import.meta.url));

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: page("./index.html"),
        privacyPolicy: page("./privacy-policy.html"),
        termsAndConditions: page("./terms-and-conditions.html"),
        aboutUs: page("./about-us.html"),
        contactUs: page("./contact-us.html"),
        faq: page("./faq.html")
      }
    }
  }
});
