# Ten druhý: the phone app

Android (and later iOS) app for Ten druhý: today, chores, chat, and push notifications. Expo (React Native) with Expo Router.

## Pair a phone

In the admin, open **People and keys**, then **Pair a phone or tablet** next to a person. Scan the QR code in the app (or type the server and the code). The phone gets its own key, bound to that person; sign it out in the same place.

## Develop

```sh
npm install
npx expo start          # Expo Go or a development build
npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
```

## Build an APK (no Android Studio needed)

```sh
npx eas-cli@latest login            # once
npx eas-cli@latest init             # once: links the Expo project (writes the project id into app.json)
npx eas-cli@latest build -p android --profile preview
```

The build runs in Expo's cloud and gives a link to the APK.

Push notifications on Android need Firebase Cloud Messaging: create a Firebase project, add an Android app with the package `dev.polivka.tendruhy`, put its `google-services.json` next to `app.json` (and set `android.googleServicesFile`), and upload the FCM V1 service account key with `npx eas-cli@latest credentials`. See https://docs.expo.dev/push-notifications/fcm-credentials/.

iOS needs an Apple Developer account; until then iPhones and iPads use the family web app at `/app/` on the server.
