# Basha IPTV — Pro Cross-Platform IPTV Player

تطبيق **Basha IPTV** هو مشغل IPTV متكامل ومستقل يعمل على **اللابتوب (Windows / macOS / Linux)** و **الموبايل (Android / iOS)** و **Android TV** مع دعم كامل للـ **Casting**.

## المميزات الأساسية
- **مصادر متعددة**: Xtream Codes API + روابط M3U/M3U8 + ملفات M3U محلية + قنوات تجريبية مجانية جاهزة فور التشغيل.
- **محرك تشغيل احترافي**: `HLS.js` + `MPEG-TS.js` + HTML5 مع اختيار الجودة، تعدد الصوتيات، ترجمة خارجية (`.srt` / `.vtt` بالعربي)، PiP، لقطة شاشة، و Stats for Nerds.
- **المشاهدة المتعددة (Multi-View)**: تشغيل لحد 4 قنوات في نفس الشاشة مع تبديل الصوت بضغطة واحدة.
- **إرسال للتليفزيون (Cast Hub)**: دعم Chromecast / Google TV + AirPlay / Remote Playback + **Basha Companion Cast** عبر الواي فاي.
- **واجهة متكيفة (Adaptive UI)**: وضع Desktop و Mobile و Android TV (تحكم بالريموت D-Pad).
- **قاعدة بيانات محلية (`IndexedDB / Dexie`)**: سرعة فائقة مع قوائم +50,000 قناة وبحث عربي ذكي.

## أوامر التشغيل والبناء
```bash
# 1. تشغيل نسخة الويب / التطوير
npm run dev

# 2. تشغيل نسخة سطح المكتب (Electron — Windows/macOS/Linux)
npm run electron:dev

# 3. بناء نسخة سطح المكتب القابلة للتثبيت (.exe / .dmg / .AppImage)
npm run electron:build

# 4. تجهيز نسخة Android Mobile & Android TV (Capacitor)
npx cap add android
npm run cap:sync
```
