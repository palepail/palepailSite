import { initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';

// For CI/CD environments, create src/environments/environment.ts with proper Firebase config
// This import will fail if the file doesn't exist - CI/CD systems must create it
import { environment } from '../environments/environment';

const app = initializeApp(environment.firebase);
export const db = getFirestore(app);

// Local testing against the Firestore emulator (`firebase emulators:start --only firestore`):
// on localhost only, set localStorage.firestoreEmulator to its port (e.g. "8080") and reload.
if (typeof location !== 'undefined' && ['localhost', '127.0.0.1'].includes(location.hostname)) {
  const port = Number(localStorage.getItem('firestoreEmulator'));
  if (Number.isInteger(port) && port > 0) connectFirestoreEmulator(db, '127.0.0.1', port);
}