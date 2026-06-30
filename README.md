# Flock-You Dashboard v2.2

Android-optimized PWA for the [flock-you](https://github.com/colonelpanichacks/flock-you) ESP32 WiFi promiscuous scanner.

## Quick Start (Local Network)

```bash
npm install
npm run dev
```

Open the printed local IP on your Android phone (same WiFi).  
Example: `http://192.168.1.100:5173`

## Build & Deploy (GitHub Pages / any static host)

```bash
npm install
npm run build
# dist/ folder is the deployable output
```

### GitHub Pages
```bash
npm install -g gh-pages
npm run build
npx gh-pages -d dist
```

Your app will be live at `https://<you>.github.io/flock-you-dashboard/`  
Add `base: "/flock-you-dashboard/"` to `vite.config.js` if deploying to a subfolder.

## Android Usage

1. Open the HTTPS URL in **Chrome on Android**
2. Plug ESP32-S3 via **USB-OTG cable**
3. Tap **⚡ CONNECT USB** → grant serial permission
4. Tap **MAP ⌖** tab → **REQUEST GPS** for phone GPS tagging
5. Chrome menu → **Add to Home Screen** to install as PWA (runs fullscreen)

## Requirements

- Chrome 89+ on Android (Web Serial API)
- USB-OTG adapter/cable
- ESP32 running flock-you firmware outputting JSON on UART @ 115200 baud

## Expected JSON format from ESP32

```json
{
  "event": "detection",
  "detection_method": "wifi_wildcard_probe",
  "protocol": "wifi_2_4ghz",
  "mac_address": "70:c9:4e:11:22:33",
  "oui": "70:c9:4e",
  "device_name": "",
  "rssi": -65,
  "channel": 6,
  "frequency": 2437,
  "ssid": ""
}
```

## PWA Icons

For full PWA install support, add icon files to `/public/`:
- `pwa-192.png` — 192×192px
- `pwa-512.png` — 512×512px  
- `apple-touch-icon.png` — 180×180px

Use the favicon.svg as a base.
