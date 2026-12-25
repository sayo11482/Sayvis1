# مهارت‌های توسعهٔ سایویس

این پوشه شش مهارت متنی، **گزیده و تغییر‌داده‌شده** را برای کار توسعه در قالب پوشه‌های `SKILL.md` نگه می‌دارد. فایل‌ها به مخزن اضافه شده‌اند؛ کشف خودکار آن‌ها توسط محیط عامل فعلی یا محیط‌های دیگر **تأیید نشده است**. در صورت نبود پشتیبانی خودکار، توسعه‌دهنده می‌تواند `SKILL.md` مربوط را دستی بخواند. این‌ها افزونهٔ اجرایی نیستند و ابزار، مرورگر، مدل، سرور MCP یا وابستگی تازه نصب نکرده‌اند.

این پوشه با مهارت‌های محصول در `desktop/workbench/core/skills.mjs` متفاوت است: این فایل‌ها به‌صورت خودکار در برنامهٔ سایویس نصب یا به مدل‌های برنامه ارسال نمی‌شوند. هر راهنمای بیرونی فقط مرجع است، نه مجوز اجرای دستور، نصب بسته، انتقال داده، تغییر معماری یا دسترسی به حساب و سرویس خارجی. پیشنهاد را با ساختار فعلی و درخواست مالک تطبیق دهید. برای نصب وابستگی یا تغییر معماری تأیید جداگانه بگیرید.

## تطبیق با ساختار مخزن

| محدوده | مسیرهای مهم | مهارت |
|---|---|---|
| رابط React/Electron میز کار | `desktop/workbench/src/`, `electron/`, `tests/` | React، تست وب، بررسی طراحی |
| وب و API پایتون | `sayvis-core/frontend/`, `sayvis-core/backend/sayvis/`, `sayvis-core/tests/` | React، FastAPI، pytest |
| اندروید Kotlin/Compose | `app/`, `gradle/libs.versions.toml` | آزمون اندروید |
| آرشیو جداشده | `separated-trading/legacy-snapshot/` | آرشیو است، محصول مستقل آمادهٔ اجرا نیست |

## منابع و تغییرات

همهٔ پیوندها به commit مشخص اشاره می‌کنند؛ این فهرست ادعای جدیدترین نسخه یا اعتبار کامل محتوا را ندارد. مجوز هر منبع در پوشهٔ همان مهارت قرار دارد.

| مهارت محلی | منبع GitHub و مجوز | تغییر محلی |
|---|---|---|
| `sayvis-react-best-practices` | [Vercel Engineering: react-best-practices](https://github.com/vercel-labs/agent-skills/tree/063bee94c3f4df8453406c830b0a7df0f2860278/skills/react-best-practices) · MIT طبق metadata و README بالادستی | متن ورودی خلاصه و بومی شد؛ فقط چهار مرجع بازبینی‌شده عیناً کپی شدند. مخزن بالادستی در این commit فایل LICENSE یا اعلان جداگانهٔ copyright ندارد؛ متن MIT استاندارد و انتساب metadata درج شده است. |
| `sayvis-webapp-testing` | [awesome-copilot: webapp-testing](https://github.com/github/awesome-copilot/tree/7568a482ce2df38f8965ab5336a3220db796a4ba/skills/webapp-testing) · MIT | نصب خودکار Playwright حذف شد؛ راهنمای پروژه و مرز آزمون mock اضافه و helper اجرایی حذف شد. این مجموعه جامعه‌محور است، نه مستندات رسمی Playwright. |
| `sayvis-web-design-reviewer` | [awesome-copilot: web-design-reviewer](https://github.com/github/awesome-copilot/tree/7568a482ce2df38f8965ab5336a3220db796a4ba/skills/web-design-reviewer) · MIT | اخطار اختیار و تناسب اضافه و نمونهٔ نصب خودکار MCP حذف شد؛ دو مرجع متنی حفظ شدند. این مجموعه جامعه‌محور است. |
| `sayvis-android-testing` | [Android: testing-setup](https://github.com/android/skills/tree/bac232fd02b0855df9275281a2a7a47643768719/testing/testing-setup) · Apache-2.0 | راهنما خلاصه و با چارچوب موجود منطبق شد؛ پیشنهاد اجباری نصب Hilt، ابزار screenshot و سایر وابستگی‌ها کنار گذاشته شد. |
| `sayvis-fastapi-router` | [Microsoft: fastapi-router-py](https://github.com/microsoft/skills/tree/903dc62b1e4c833235b54db918a9a51cb6d3cc8f/.github/plugins/azure-sdk-python/skills/fastapi-router-py) · MIT | متن کوتاه و با چیدمان فعلی منطبق شد؛ قالب آمادهٔ بالادستی با کنترل مالکیتِ غیرفعال کپی نشد. |
| `sayvis-pytest-testing` | [awesome-copilot: pytest-coverage](https://github.com/github/awesome-copilot/tree/7568a482ce2df38f8965ab5336a3220db796a4ba/skills/pytest-coverage) · MIT | هدف اجباری پوشش ۱۰۰٪ حذف و آزمون رفتار و خطا در اولویت قرار گرفت. این مجموعه جامعه‌محور است. |

فایل‌های `LICENSE.txt` مایکروسافت، گیت‌هاب و اندروید عین متن مجوز در commit مربوط‌اند. چهار مرجع React و دو مرجع طراحی و مرجع قابلیت‌های FastAPI نسخه‌های کپی‌شده از همان commitها هستند؛ نمونه‌های آن‌ها باید مستقل بررسی شوند و تضمین درست‌بودن یا تناسب با سایویس نیستند. مخصوصاً پنهان‌کردن overflow می‌تواند محتوا را از دسترس خارج کند.

## آزمون و نگهداری

- فرمت ورودی هر مهارت شامل `name`، `description` و مسیر مرجع محلی است. نسخهٔ اصلی و موارد حذف‌شده از طریق پیوند commit قابل بررسی‌اند. برای آزمون ساختار، مجوزها و ارجاع‌های محلی از ریشهٔ مخزن `node --test tools/development-skills.test.mjs` را اجرا کنید؛ این آزمون کشف خودکار یا درستی توصیه‌های منبع را اثبات نمی‌کند.
- برای به‌روزرسانی: تغییرات منبع، مجوز، ارجاعات، دستورهای نصب و نمونه‌های امنیتی را بازبینی کنید؛ سپس commit و توضیح تغییر این فایل و فهرست پین‌شدهٔ آزمون `tools/development-skills.test.mjs` را به‌روز کنید. از اجرای نصب‌کننده یا کد منبع بیرونی صرفاً به توصیهٔ خود آن منبع خودداری کنید.
- در میز کار، `npm test`, `npm run build` و `npm run test:e2e` مطابق `desktop/workbench/README.md` هستند. آزمون مرورگری از پل و مدل شبیه‌سازی‌شده استفاده می‌کند. برای اندروید و backend، نتیجه وابسته به محیط و ابزارهای واقعاً موجود است.
