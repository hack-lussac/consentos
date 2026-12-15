# ANTIMORA consent for mobile apps

Ask for consent inside an Android or iOS app and keep the same proof you keep for your website.
No third-party libraries. Each SDK is one small file.

## Before you start
1. In ANTIMORA open **Websites**, choose your website, then **Show snippet > Mobile apps**.
2. Enter your Android package name or iOS bundle id (for example `com.acme.shop`) and press **Register app**.
   Register both if you ship both. Each is saved as `app://<id>`.
3. Copy your website key and API address from the same panel.

## Android (Kotlin)
Copy `android/src/main/kotlin/live/antimora/consent/Antimora.kt` into your app. Add the internet permission to the manifest:
`<uses-permission android:name="android.permission.INTERNET" />`

```kotlin
Antimora.init(applicationContext, "https://YOUR-API", "YOUR-WEBSITE-KEY")
Antimora.load { result ->
    result.onSuccess { purposes ->
        if (!Antimora.hasChoice()) showConsentScreen(purposes)   // your own screen
    }
}
// On the buttons of your screen:
Antimora.acceptAll { }            // or Antimora.rejectAll { }
Antimora.decide(mapOf("analytics" to true, "marketing" to false), { })
// Before starting any tracker:
if (Antimora.isGranted("analytics")) startAnalytics()
// A "withdraw consent" button in your settings:
Antimora.withdrawAll { }
```

## iOS (Swift)
In Xcode: **File > Add Package Dependencies > Add Local...** and choose the `ios` folder.

```swift
import AntimoraConsent

Antimora.configure(apiBase: "https://YOUR-API", websiteKey: "YOUR-WEBSITE-KEY")
Antimora.load { result in
    if case .success(let purposes) = result, !Antimora.hasChoice { showConsentScreen(purposes) }
}
Antimora.acceptAll { _ in }       // or Antimora.rejectAll { _ in }
Antimora.decide(["analytics": true, "marketing": false]) { _ in }
if Antimora.isGranted("analytics") { startAnalytics() }
Antimora.withdrawAll { _ in }
```

## Good to know
- The choice is saved on the device first, so the app respects it even without a network. If sending fails you get a failure result: retry later.
- Purposes marked essential are always granted and are not sent.
- The anonymous ID created on the device (`subjectId`) is what links the choice to later withdrawals. It is not your user's account.
- Show the choice before any tracker or advertising SDK starts, and give people a way to change it later (your settings screen).
- Choices from the app appear in Consent records and the Consent proof report like website choices.
- The app address is not a secret. Registering it limits which app ids can save choices, and requests are rate limited.
- Apple and Google ask what data your app collects (App Privacy labels, Data safety form). Fill those in to match your purposes.
