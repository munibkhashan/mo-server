# أخبار كلود لمجتمع نادي

خط يومي: رصد ← بطاقة + منشور ← موافقة منيب على تلجرام ← نشر على nadi.online/c/claude.

| القطعة | وين |
|---|---|
| البطاقة | `news/card.html` + `news/render.py` (خط ثمانية، هوية منيب الليلية، شعار Claude من simple-icons) |
| الصور | `public/cards/<id>.jpg` بتنخدم على https://mo.29nt2vnpm4.workers.dev/cards/<id>.jpg |
| سجل كل دفعة | `news/batches/batch-YYYY-MM-DD.json` |
| حالة كل خبر | D1 `news_<id>`: pending ← approved / edit_wait ← edit / rejected ← published |
| الأزرار والرد للتعديل | `src/news.js` |
| المهام | «mo · أخبار كلود لنادي» يومياً، «mo · نشر نادي (يومي)» الساعة 6:43 المسا |

## إنتاج بطاقة

```
python3 news/render.py --title "..." --hl "كلمة من العنوان" --why "سطر ليش مهم" \
  --en "Feature name" --source "claude.com" --kick "14 DEC 2026" --out public/cards/<id>.jpg
```
بيرفض النص الطويل أو الشرطة الطويلة أو إذا ثمانية ما حمّل. بعد الرندر لازم تفتح الصورة وتشوفها.

## رفع البطاقة على نادي من المتصفح المدمج

نادي بيمنع fetch لدومين ثاني، بس الصور بتحمل. فبنرسم الصورة على canvas ونحطها بخانة الصور:
img.crossOrigin="anonymous" ← canvas ← toBlob ← File ← input[type=file][multiple] ← change.
