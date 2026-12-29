#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:-"$HOME/Library/Android/sdk"}
export PATH="$JAVA_HOME/bin:$sdk/build-tools/36.0.0:$PATH"
jar="$sdk/platforms/android-36/android.jar"
keydir=${AW_SIGN_DIR:-"$HOME/.config/allworker/android"}
umask 077
mkdir -p "$keydir" ../data
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir "$out/classes"
aapt2 compile --dir res -o "$out/res.zip"
aapt2 link -I "$jar" --manifest AndroidManifest.xml --java "$out" -o "$out/base.apk" "$out/res.zip"
javac --release 11 -encoding UTF-8 -cp "$jar" -d "$out/classes" ./*.java "$out/io/github/astonikum/allworker/R.java"
d8 --min-api 28 --lib "$jar" --output "$out" "$out"/classes/io/github/astonikum/allworker/*.class
(cd "$out" && zip -q base.apk classes.dex)
zipalign -f -p 4 "$out/base.apk" "$out/aligned.apk"
if [[ ! -e "$keydir/release.p12" && ! -e "$keydir/pass" ]]; then
    openssl rand -hex 32 > "$keydir/pass"
    keytool -genkeypair -keystore "$keydir/release.p12" -storetype PKCS12 -storepass:file "$keydir/pass" \
      -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Allworker" -alias release
fi
apk=../data/Allworker.apk
apksigner sign --ks "$keydir/release.p12" --ks-pass file:"$keydir/pass" --out "$apk" "$out/aligned.apk"
apksigner verify --verbose --print-certs "$apk"
aapt dump badging "$apk" | grep -E "^(package|application:|launchable-activity|sdkVersion|targetSdkVersion)"
