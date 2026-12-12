#!/usr/bin/env bash
# Builds Mafia.apk with the plain Android SDK tools (no Gradle). Needs ANDROID_HOME and a JDK 17+.
# Signing: KEYSTORE (path) and KEYSTORE_PASS. Without them a throwaway key is made, and phones must uninstall before updating.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | grep -v rc | sort -V | tail -1)"; JAR="$(ls "$ANDROID_HOME"/platforms/android-3[4-9]/android.jar | sort -V | head -1)"
VC="${VERSION_CODE:-1}"; O=build; rm -rf $O; mkdir -p $O/classes
"$BT/aapt2" compile --dir res -o $O/res.zip
"$BT/aapt2" link -o $O/app.apk -I "$JAR" --manifest AndroidManifest.xml -A assets --min-sdk-version 26 --target-sdk-version 34 --version-code "$VC" --version-name "1.$VC" $O/res.zip
javac -nowarn --release 11 -cp "$JAR" -d $O/classes $(find src -name '*.java')
"$BT/d8" --release --min-api 26 --lib "$JAR" --output $O $(find $O/classes -name '*.class')
(cd $O && zip -q app.apk classes.dex)
"$BT/zipalign" -f 4 $O/app.apk $O/aligned.apk
if [[ -z "${KEYSTORE:-}" ]]; then KEYSTORE=$O/temp.jks; KEYSTORE_PASS=temporary
  keytool -genkeypair -keystore $KEYSTORE -storepass $KEYSTORE_PASS -alias mafia -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Mafia" 2>/dev/null; fi
export KEYSTORE_PASS; "$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out ../Mafia.apk $O/aligned.apk
"$BT/apksigner" verify ../Mafia.apk
# Nothing but the app itself may ship.
if unzip -l ../Mafia.apk | grep -iE '\.env|\.pem|\.jks|\.db'; then echo "Unexpected file in the APK"; exit 1; fi
ls -l ../Mafia.apk
