# mo-server

خادم mo على Cloudflare Workers.

- `src/index.js`: ويبهوك تلجرام، تسليم الرسائل، وكل دقيقة: تنفيذ خيار منتظر (قراءة محتوى) وتصحية mo إذا في وارد.
- `src/store.js`: المخزن على قاعدة D1 اسمها mo (جدول kv).
- `src/share.js`: أي محتوى بيوصل (رابط، صورة، ملف، رسالة محوّلة): أزرار الخيارات أول، وبعدين القراءة والتنفيذ. المحتوى المقروء بينحفظ بجدول `shares` أسبوعين.
- `src/reel/capture.js`: القراءة نفسها. `sources.js` تيك توك وفيسبوك و X، `article.js` المقالات، `tasks.js` تعليمات كل خيار.
- تجربة بدون رسائل لمنيب: سطر بـ `shares` ({url, chatId}) وسطر `job_` بـ kv ({share, action, quiet: true, ts}). النتيجة بحقل `result` أو `error` بنفس سطر `shares`.
- `test/run.mjs`: اختبار محلي بدون شبكة: `npm test`.

المفاتيح محفوظة كأسرار عند Cloudflare، ومش موجودة بهالريبو.
أي دفع على main بيترفع لحاله إذا الريبو مربوط بالـ Worker من لوحة Cloudflare.
