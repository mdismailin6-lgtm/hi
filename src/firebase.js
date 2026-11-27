import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getFunctions } from "firebase/functions";

const firebaseConfig = {
  apiKey: "AIzaSyBg8iqrCrw-VUyeL97v87mzPjrEG6UpteM",
  authDomain: "allvs-chnh.firebaseapp.com",
  projectId: "allvs-chnh",
  storageBucket: "allvs-chnh.firebasestorage.app",
  messagingSenderId: "63198476873",
  appId: "1:63198476873:web:6f8adaecb3b05f424f1d98",
  measurementId: "G-CQGSM58EPZ"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app, "asia-south1");
