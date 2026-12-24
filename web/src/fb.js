import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { g } from './gender.js';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'firebase/functions';

// Production: put the web app config from the Firebase console in .env.production as
// VITE_FIREBASE_CONFIG={"apiKey":"...","authDomain":"...","projectId":"...","appId":"..."}
const env = import.meta.env;
const config = env.VITE_FIREBASE_CONFIG
  ? JSON.parse(env.VITE_FIREBASE_CONFIG)
  : { apiKey: 'demo-key', authDomain: 'demo-yoga.firebaseapp.com', projectId: 'demo-yoga', appId: '1:0:web:0' };

export const app = initializeApp(config);
export const auth = getAuth(app);
auth.languageCode = 'he';
export const db = getFirestore(app);
export const fns = getFunctions(app, 'europe-west1');
export const usingEmulators = env.DEV && env.VITE_USE_EMULATORS !== 'false';

if (usingEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
}

/** Calls a Cloud Function; errors keep the server's Hebrew message and details. */
export async function call(name, data) {
  try {
    return (await httpsCallable(fns, name)(data)).data;
  } catch (e) {
    const known = e.code && e.code !== 'functions/internal' && e.code !== 'functions/unavailable' || /[\u0590-\u05FF]/.test(e.message || '');
    const err = new Error(known ? e.message : `משהו השתבש. ${g('נסי', 'נסה')} שוב בעוד רגע.`);
    err.code = e.code;
    err.details = e.details;
    throw err;
  }
}
