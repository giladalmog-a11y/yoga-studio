# מדריך העלייה לאוויר

המערכת בנויה ונבדקה מקומית. כדי שלקוחות אמיתיות ישתמשו בה צריך לפתוח כמה חשבונות. את זה רק אתם יכולים לעשות: הם על שמכם, ובחלקם על שם העסק. אחרי שהחשבונות מוכנים, ההעלאה עצמה היא כמה פקודות.

## מה צריך לפני שמתחילים

| מה | למה | מי |
| --- | --- | --- |
| פרויקט Firebase חדש, בתוכנית Blaze (תשלום לפי שימוש) | אתר, מסד נתונים, שרת, כניסה עם SMS | אתה |
| חשבון סליקה ב-Grow על שם העסק, עם גישת API | אשראי, Apple Pay ו-Google Pay | אשתך (בעלת העסק) |
| דומיין, למשל `studio-name.co.il` | כתובת האתר. Apple Pay דורש דומיין מאומת | אחד מכם |
| תקנון, מדיניות ביטולים ומדיניות פרטיות | חובה באתר שמוכר ושומר מספרי טלפון | מומלץ עם עו״ד או רו״ח |

> כדאי פרויקט Firebase נפרד, ולא `gilad-project`: כך החיוב, ההרשאות והנתונים של הסטודיו לא מתערבבים עם מערכות אחרות.

## 1. Firebase

1. ב-[console.firebase.google.com](https://console.firebase.google.com) יוצרים פרויקט חדש ומעבירים אותו לתוכנית **Blaze**. בלי Blaze אין Cloud Functions ואין SMS. בסטודיו קטן העלות של האתר, מסד הנתונים והשרת קרובה לאפס, אבל כל SMS מחויב בנפרד לפי מדינת היעד. בודקים את המחיר העדכני בדף התמחור של Firebase Authentication.
2. **Authentication → Sign-in method → Phone**: מפעילים.
3. **Authentication → Settings → SMS region policy**: מתירים רק את ישראל. זה מונע ניצול לרעה של שליחת SMS (toll fraud).
4. **Authentication → Settings → Authorized domains**: מוסיפים את הדומיין.
5. **Firestore Database → Create**: מצב Production. מיקום `me-west1` (תל אביב) או `europe-west1`.
6. **Project settings → Your apps → Web app**: יוצרים אפליקציית ווב ומעתיקים את ה-config.

בתיקיית הפרויקט יוצרים קובץ `.env.production` עם ה-config בשורה אחת:

```
VITE_FIREBASE_CONFIG={"apiKey":"...","authDomain":"...","projectId":"...","storageBucket":"...","messagingSenderId":"...","appId":"..."}
```

ומחברים את הפרויקט:

```bash
npx firebase login
```

```bash
npx firebase use --add
```

## 2. Grow (סליקה)

1. פותחים חשבון עסקי ב-Grow ומבקשים מהתמיכה **גישת API** לדף תשלום שתומך באשראי, Apple Pay ו-Google Pay. מקבלים `userId` ו-`pageCode`, קודם לסביבת בדיקות ואחר כך לייצור.
2. מעתיקים את `functions/.env.example` לקובץ `functions/.env.<project-id>` וממלאים:
   - `PAYMENT_PROVIDER=grow`
   - `PUBLIC_URL=https://הדומיין-שלכם`
   - `GROW_BASE_URL`, `GROW_USER_ID`, `GROW_PAGE_CODE`
3. **לפני שמקבלים תשלומים אמיתיים** צריך לאמת מול Grow שלושה דברים שלא מופיעים בתיעוד הציבורי שלהם. בקוד הם מסומנים במילה `VERIFY`, בקובץ `functions/payments.js`:
   - כתובת השרת של סביבת הייצור.
   - מבנה התשובה של `createPaymentProcess`. הקוד מניח `{ status: 1, data: { url, processId, processToken } }`.
   - שמות השדות בהודעת השרת (notify) שנשלחת אחרי תשלום. הקוד מקבל כמה צורות נפוצות.

   הכי פשוט לבקש מהתמיכה של Grow דוגמה של תשובה ושל הודעת notify, או לבצע תשלום אחד בסביבת הבדיקות ולקרוא את הלוג של הפונקציה `paymentNotify` במסוף Firebase.
4. **Apple Pay**: ‏Grow נותנים קובץ בשם `apple-developer-merchantid-domain-association`. שמים אותו ב-`web/public/.well-known/` כדי שיוגש מ-`https://הדומיין/.well-known/apple-developer-merchantid-domain-association`.
5. לפי התיעוד של Grow, ל-Apple Pay ול-Google Pay אין סביבת בדיקות. לכן בודקים אותם בעסקה אמיתית קטנה, למשל מוצר במחיר 1 ₪ שמוסתר מיד אחרי הבדיקה. Google Pay עובד שם רק ב-Chrome באנדרואיד.

## 3. העלאה

```bash
npm run deploy
```

הפקודה בונה את האתר ומעלה את האתר, הפונקציות, כללי האבטחה והאינדקסים.

טעינת מערכת השעות, המחירון ומנהלת ראשונה (המספר של אשתך):

```bash
gcloud auth application-default login
```

```bash
GOOGLE_CLOUD_PROJECT=<project-id> node scripts/seed.mjs --admin 05XXXXXXXX
```

מערכת השעות, המחירים והמורות בקובץ הזה הם **דוגמה**. אחרי הכניסה מתקנים אותם באתר הניהול: לשונית "מחירון", לשונית "הגדרות", ועריכת כל שיעור במערכת השעות.

## 4. דומיין

**Hosting → Add custom domain**: מוסיפים את הדומיין ומעדכנים את רשומות ה-DNS לפי ההוראות. תעודת HTTPS מונפקת אוטומטית.

## 5. בדיקה אחרונה לפני שמפרסמים ללקוחות

- כניסה עם מספר אמיתי, קבלת SMS, השלמת שם.
- הרשמה לשיעור וביטול שלו.
- קנייה בסביבת הבדיקות של Grow, ובדיקה שהכניסות נוספו.
- עסקה אמיתית קטנה ב-Apple Pay וב-Google Pay.
- כניסה לאתר הניהול עם המספר של אשתך, ובדיקה שהקנייה מופיעה בלשונית "תשלומים".

## מה עוד כדאי בהמשך

- **קבלות**: עסק חייב להנפיק קבלה על כל תשלום. ל-Grow יש שדות לחשבונית (`invoiceName`, `invoiceNotifyUrl`). שווה לבדוק איתם אם הם מנפיקים קבלה אוטומטית, או לחבר את חשבונית ירוקה.
- **תזכורות**: הודעת SMS או וואטסאפ יום לפני השיעור (Cloud Scheduler + ספק הודעות).
- **מנוי בהוראת קבע**: Grow תומכים בחיובים חוזרים. כרגע מנוי חודשי נקנה כל חודש מחדש.
