import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

/**
 * Firebase config comes from environment variables — never from a committed
 * config file. The repo used to ship `firebase-applet-config.json` pointing
 * at Google's shared AI Studio project (gen-lang-client-0668155476); that
 * file is deleted. Use YOUR OWN Firebase project (see FIREBASE_SETUP.md).
 *
 * In AI Studio, set these in Secrets. On Render, set them as env vars
 * (they are baked into the build, so redeploy after changing them).
 * VITE_FIREBASE_DATABASE_ID is optional — set it only if your data lives
 * in a named Firestore database instead of the default one.
 */
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const firestoreDatabaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID as string | undefined;

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  throw new Error(
    'Firebase is not configured. Set the VITE_FIREBASE_* environment variables — see FIREBASE_SETUP.md for the values to copy from your Firebase console.'
  );
}

const app = initializeApp(firebaseConfig);
// Specifying the database id keeps this app on its own named database
// instead of the project's (default) one, when one is configured.
export const db = firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

// Full-page fallback for when the popup opens and closes itself
// (mobile browsers do this to Firebase popups). The page reloads after
// Google sign-in, so callers stash workspace state first.
export async function signInWithGoogleRedirect() {
  return signInWithRedirect(auth, googleProvider);
}

export async function getGoogleRedirectResult() {
  return getRedirectResult(auth);
}

export async function signOutAccount() {
  return signOut(auth);
}
