export const environment = {
  production: true,
  // Realtime key for Monkeys multiplayer (publish + subscribe). Leave as is to switch it off.
  ablyApiKey: 'YOUR_ABLY_KEY_HERE',
  devMode: false,
  firebase: {
    apiKey: "YOUR_API_KEY_HERE",
    authDomain: "YOUR_PROJECT.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT.firebasestorage.app",
    messagingSenderId: "YOUR_SENDER_ID",
    appId: "YOUR_APP_ID",
    measurementId: "YOUR_MEASUREMENT_ID"
  }
};