#!/bin/bash
# تركيب خادم mo على Cloudflare. بيتشغّل مرة وحدة. آمن تعيده لو وقف بالنص.
set -e
cd "$(dirname "$0")"
echo "1/6 تنزيل الأدوات..."
npm install --no-fund --no-audit
echo "2/6 تسجيل الدخول لـ Cloudflare (بيفتح المتصفح، اكبس Allow)..."
npx wrangler whoami >/dev/null 2>&1 || npx wrangler login
if grep -q REPLACE_WITH_D1_ID wrangler.toml; then
  echo "3/6 إنشاء قاعدة البيانات..."
  npx wrangler d1 create mo >/dev/null 2>&1 || true
  ID=$(npx wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s);const d=a.find(x=>x.name==="mo");console.log(d?(d.uuid||d.database_id||""):"")})')
  if [ -z "$ID" ]; then echo "ما قدرت ألاقي قاعدة البيانات mo. ابعت هالسطر لكلود."; exit 1; fi
  sed -i.bak "s/REPLACE_WITH_D1_ID/$ID/" wrangler.toml && rm -f wrangler.toml.bak
else
  echo "3/6 قاعدة البيانات مربوطة من قبل."
fi
echo "4/6 قاعدة البيانات جاهزة ومنقولة عليها آخر حالة."
echo "5/6 رفع الخادم..."
npx wrangler deploy | tee .deploy.log
URL=$(grep -oE 'https://[a-z0-9.-]+\.workers\.dev' .deploy.log | head -1)
echo "6/6 المفاتيح. الصق كل مفتاح لما يطلبه واكبس Enter (ما بيظهر على الشاشة). لو مفتاح مش معك هلأ اكبس Ctrl+C وارجع شغّل الملف بعدين."
for S in TELEGRAM_BOT_TOKEN ANTHROPIC_API_KEY GEMINI_API_KEY APIFY_TOKEN MO_FIRE_TOKEN; do
  if npx wrangler secret list 2>/dev/null | grep -q "\"$S\""; then echo "$S موجود، تجاوزته."; else echo; echo ">> $S"; npx wrangler secret put "$S"; fi
done
if [ -n "$URL" ]; then
  echo; echo "ربط تلجرام بالخادم الجديد..."
  curl -s "$URL/api/setup"; echo
  echo "فحص:"; curl -s "$URL/api/health"; echo
  echo; echo "خلص. عنوان الخادم: $URL"
  echo "انسخ هالعنوان وابعته لكلود."
fi
