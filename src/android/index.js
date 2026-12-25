/* @mn/blocks/android: the site inside its Android app (ops/android-app.mjs makes the app).
   Pairs with @mn/blocks/server/app-release. No @capacitor packages needed: it uses the bridge
   Capacitor injects into the page. */
export { isNativeApp, installedApp, backStep, runBackStep, saveBlobLink, initAndroidApp } from './native.js';
export { CHECK_EVERY, UPDATE_LATER_KEY, dueForCheck, pickUpdate, readDismissed, saveDismissed, releaseLine } from './updates.js';
export { AppUpdateBar, useAppUpdate } from './AppUpdateBar.jsx';
export { pushClient, alertsStatus, setAlertChannels, enableAlerts, disableAlerts, refreshAlerts, onAlertOpened, openAlertSettings } from './alerts.js';
export { PhoneAlerts } from './PhoneAlerts.jsx';
export { APP_SIGNIN_EVENT, APP_SIGNIN_ERRORS, parseAppReturn, startAppGoogleSignIn, finishAppSignIn, initAppSignIn, canAppGoogleSignIn, canPickGoogleAccount, forgetGoogleAccount } from './signin.js';
export { onShared, SHARE_LIMITS } from './share.js';
export { onAppAction } from './actions.js';
export { canTakePhoto, takePhoto, leftPhoto } from './camera.js';
export { AppLockSwitch, appLockStatus } from './AppLockSwitch.jsx';
