#!/usr/bin/env bash
# Validate and test the exact release artifact; never rebuild it for the emulator.
set -euo pipefail
directory="${1:?Expected APK directory}"
expected="${2:?Expected Android ABI}"
mode="${3:-}"
if [[ "$mode" != "" && "$mode" != "--run" ]]; then
  echo "Invalid mode: $mode" >&2
  exit 2
fi
mapfile -d '' -t apks < <(find "$directory" -type f -name '*.apk' -print0)
if (( ${#apks[@]} != 1 )); then
  echo "Expected one release APK, found ${#apks[@]}" >&2
  exit 1
fi
apk="${apks[0]}"
python3 - "$apk" "$expected" <<'PY'
import sys
import zipfile

apk, expected = sys.argv[1:]
try:
    with zipfile.ZipFile(apk) as artifact:
        abis = {
            name.split("/")[1]
            for name in artifact.namelist()
            if name.startswith("lib/") and name.count("/") == 2 and name.endswith(".so")
        }
except (OSError, zipfile.BadZipFile) as error:
    sys.exit(f"Unreadable APK: {error}")
print("Native APK ABIs:", ", ".join(sorted(abis)) or "none")
if expected not in abis:
    sys.exit(f"Release APK does not contain native libraries for {expected}.")
PY
sha256sum "$apk"
if [[ "$mode" != "--run" ]]; then
  exit 0
fi
# These suites reset app data. Do not run them on a physical or shared device.
if [[ "${GITHUB_ACTIONS:-}" != "true" ]] || ! [[ "$(adb get-serialno | tr -d '\r\n')" =~ ^emulator-[0-9]+$ ]]; then
  echo "Native smoke is restricted to a disposable GitHub Actions emulator." >&2
  exit 2
fi
actual="$(adb shell getprop ro.product.cpu.abilist | tr -d '\r\n')"
case ",$actual," in
  *",$expected,"*) ;;
  *) echo "Emulator ABIs ($actual) do not include $expected." >&2; exit 1 ;;
esac
test "$(adb shell getprop sys.boot_completed | tr -d '\r\n')" = 1
# Prevent an idle/locked emulator from swallowing a cold-start interaction.
if [[ -n "${HAMZA_QA_FLOW:-}" ]]; then
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell wm dismiss-keyguard
fi
adb install "$apk"
adb shell pm path com.hamza.app | grep '^package:'
installer="$(mktemp)"
qa_debug="$(mktemp -d)"
cleanup(){
  rm -f "$installer"
  rm -rf "$qa_debug"
  if [[ "${offline_enabled:-}" = 1 ]]; then
    adb shell cmd connectivity airplane-mode disable >/dev/null 2>&1 || true
    adb shell svc wifi enable >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
curl --fail --silent --show-error --location --retry 3 https://get.maestro.mobile.dev -o "$installer"
bash "$installer"
export PATH="$HOME/.maestro/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1
maestro --version
# The disposable Android emulator must pass without mobile data or Wi-Fi.
offline_enabled=1
adb shell cmd connectivity airplane-mode enable >/dev/null
adb shell svc wifi disable >/dev/null
test "$(adb shell settings get global airplane_mode_on | tr -d '\r\n')" = 1
test "$(adb shell settings get global wifi_on | tr -d '\r\n')" = 0
# Each flow resets only this disposable emulator. Continue after a failed assertion
# so a translation problem cannot hide stock/payment failures in later flows.
failed=0
flows=(smoke supplier-receipts customer-orders-ar customer-orders-fr)
case "${HAMZA_QA_FLOW:-}" in
  '') ;;
  customer-orders-ar|customer-orders-fr) flows=("$HAMZA_QA_FLOW") ;;
  backup-picker)
    # Two public synthetic fixtures on this disposable emulator only.
    adb shell mkdir -p /sdcard/Download
    adb push tests/fixtures/hamza-ci-restore.json /sdcard/Download/hamza-ci-restore.json
    adb push tests/fixtures/hamza-ci-invalid.json /sdcard/Download/hamza-ci-invalid.json
    for name in hamza-ci-restore.json hamza-ci-invalid.json; do
      adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file:///sdcard/Download/$name" >/dev/null
    done
    flows=(backup-picker)
    ;;
  print-delivery-pdf)
    adb install "${RUNNER_TEMP:?}/hamza-pdf-probe.apk"
    python3 - "$qa_debug/hamza-ci-delivery.json" <<'PY_FIXTURE'
import json, sys
from pathlib import Path

source = json.loads(Path("tests/fixtures/bon-de-sortie.json").read_text())
lines = [dict(row, total=row["qty"] * row["unitPrice"]) for row in source["lines"]]
total = sum(row["total"] for row in lines)
assert total * 100 == source["expectedTotalCentimes"]
products = [{"id": row["productId"], "name": row["productName"], "qty": 0, "price": row["unitPrice"]} for row in lines]
delivery = {"id": 81, "number": "BL-81", "type": "delivery", "status": "مسجل",
            "date": source["date"], "customerName": source["customerName"], "lines": lines, "total": total}
envelope = {"app": "HamZa", "schemaVersion": 1, "exportedAt": "2026-10-15T12:00:00Z",
            "data": {"language": "FR", "products": products, "documents": [delivery]}}
Path(sys.argv[1]).write_text(json.dumps(envelope, ensure_ascii=False), encoding="utf-8")
PY_FIXTURE
    adb shell mkdir -p /sdcard/Download
    adb push "$qa_debug/hamza-ci-delivery.json" /sdcard/Download/hamza-ci-delivery.json
    adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/hamza-ci-delivery.json >/dev/null
    flows=(print-delivery-pdf)
    ;;
  *) echo 'Unexpected disposable QA flow' >&2; exit 2 ;;
esac
for flow in "${flows[@]}"; do
  printf '\n=== %s ===\n' "$flow"
  if [[ "${HAMZA_QA_PRINT_TRACE:-0}" == "1" && "$flow" == customer-orders-* ]]; then
    adb logcat -c
  fi
  if maestro test --debug-output="$qa_debug/$flow" --test-output-dir="$qa_debug/$flow" ".maestro/$flow.yaml"; then
    if [[ "$flow" == print-delivery-pdf ]]; then
      pdf_path="$qa_debug/hamza-ci-print.pdf"
      mapfile -t printed < <(adb shell find /sdcard/Download -maxdepth 1 -type f -name '*.pdf' | tr -d '\r')
      [[ ${#printed[@]} == 1 && "${printed[0]}" == /sdcard/Download/*.pdf ]]
      adb pull "${printed[0]}" "$pdf_path"
      pdfinfo "$pdf_path" | grep -Eq '^Pages:[[:space:]]+1$'
      pdftotext -layout "$pdf_path" "$qa_debug/hamza-ci-print.txt"
      python3 - "$qa_debug/hamza-ci-print.txt" <<'PY_ASSERT'
import json, re, sys, unicodedata
from pathlib import Path

normalize = lambda value: " ".join(unicodedata.normalize("NFKC", value).split())
text = normalize(Path(sys.argv[1]).read_text(encoding="utf-8"))
fixture = json.loads(Path("tests/fixtures/bon-de-sortie.json").read_text())
for value in ["BL-81", fixture["date"], fixture["customerName"], "2 390,00 DH",
              *[row["productName"] for row in fixture["lines"]]]:
    if normalize(value) not in text:
        raise SystemExit(f"Printed synthetic document missed expected value: {value}")
assert re.search(r"(?<!\d)350,00 DH", text) and re.search(r"(?<!\d)7,00 DH", text)
assert not re.search(r"\bTVA\b", text)
print("Verified all six lines, saved date, key unit prices, TTC and no TVA on one native PDF page.")
PY_ASSERT
    fi
    printf 'PASS: %s\n' "$flow"
  else
    printf 'FAIL: %s\n' "$flow" >&2
    failed=1
    # Report exception class names for diagnosis without exposing raw logs,
    # synthetic screenshots, or the APK through the public repository.
    find "$qa_debug/$flow" -type f -name maestro.log -exec grep -Eo '([A-Za-z_][A-Za-z0-9_$]*[.])*[A-Za-z_][A-Za-z0-9_$]*(Exception|Error)' {} + |
       sort -u | sed -n '1,18p' || true
    adb get-state || true
    if [[ -n "${HAMZA_QA_FLOW:-}" ]]; then
      # Startup classification aid, no stack traces, error messages or payloads.
      adb shell pidof com.hamza.app >/dev/null && echo 'HamZa process alive' || true
      adb logcat -d -b crash | grep -Eo 'FATAL EXCEPTION|Process: com[.]hamza[.]app|[A-Za-z0-9_$.]+(Exception|Error)' |
        sort -u | head -16 || true
    fi
    # Distinguish the print spooler from a tap that remains in HamZa.
    # Print known component names only, not arguments, raw UI or artifacts.
    adb shell dumpsys activity activities | grep -E 'mResumedActivity|topResumedActivity' |
      grep -Eo '(com[.]hamza[.]app|com[.]android[.]printspooler)/[A-Za-z0-9._$]+' |
      sort -u || true
    # Include only allowlisted controls and error labels from the synthetic UI.
    if adb shell uiautomator dump /data/local/tmp/hamza-ui.xml >/dev/null; then
      adb exec-out cat /data/local/tmp/hamza-ui.xml | python3 -c '
import sys
from xml.etree import ElementTree
for node in ElementTree.parse(sys.stdin).iter("node"):
    ident = node.get("resource-id", "").rsplit("/", 1)[-1]
    label = node.get("text", "")
    if ident in ("hamza-toggle-language", "hamza-language-subtitle", "hamza-home", "hamza-invoice-print", "destination_spinner") or label in (
        "تسيير تجاري", "Gestion commerciale", "تعذرات طباعة الوثيقة.",
        "Impossible d’imprimer le document.", "طباعة بلا صور", "Imprimer sans photos"
    ) or label.startswith("QA PDF probe: "):
        print(ident, repr(label), repr(node.get("content-desc")), node.get("bounds"))
' || true
      adb shell rm -f /data/local/tmp/hamza-ui.xml || true
    fi
  fi
  if [[ "${HAMZA_QA_PRINT_TRACE:-0}" == "1" && "$flow" == customer-orders-* ]]; then
    # No timestamps, paths, raw errors or document information.
    adb logcat -d -s ReactNativeJS:I | grep -Eo 'HAMZA_QA_PRINT (AR|FR) (press-in|press|render-start|file-ready|native-invoked|native-returned|rejected)\b' | tail -20 || true
  fi
done
exit "$failed"
