#!/usr/bin/env bash
# Build the disposable PDF receiver, not the HamZa app. No release credentials.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || exit 2
output="${1:?Provide a runner temporary destination}"
case "$output" in "${RUNNER_TEMP:?}"/*) ;; *) exit 2 ;; esac
sdk="${ANDROID_HOME:?}"
mapfile -t versions < <(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V)
tools="${versions[-1]}"
jar="$sdk/platforms/android-35/android.jar"
test -f "$jar"
src="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/classes" "$tmp/dex"
javac --release 8 -classpath "$jar" -d "$tmp/classes" "$src/ProbeActivity.java"
"$tools/d8" --min-api 29 --lib "$jar" --output "$tmp/dex" "$tmp/classes/org/hamza/qapdfprobe/ProbeActivity.class"
"$tools/aapt2" link -I "$jar" --manifest "$src/AndroidManifest.xml" -o "$tmp/probe-unsigned.apk"
(cd "$tmp/dex" && zip -q "$tmp/probe-unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$tmp/probe-unsigned.apk" "$tmp/probe-aligned.apk"
keytool -genkeypair -keystore "$tmp/test-signing.p12" -storetype PKCS12 -storepass disposable-only \
  -keyalg RSA -keysize 2048 -alias qa -dname 'CN=Disposable Android QA' -validity 3 >/dev/null 2>&1
"$tools/apksigner" sign --ks "$tmp/test-signing.p12" --ks-pass pass:disposable-only \
  --out "$output" "$tmp/probe-aligned.apk"
"$tools/apksigner" verify "$output"
