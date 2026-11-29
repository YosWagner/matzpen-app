# מצפן משימות

אפליקציית משימות אישית: פתקים בסגנון Keep, מטריצת דחוף/חשוב, שיבוץ ביומן Google, מעקב אחרי ביצוע, ווידג'ט למסך הבית באנדרואיד.

## מבנה

| תיקייה | מה יש בה | איך מתעדכן |
|---|---|---|
| `docs/` | הממשק (HTML/JS), מוגש ב־GitHub Pages | אוטומטית: האפליקציה טוענת את הגרסה העדכנית בכל פתיחה |
| `android/` | מעטפת אנדרואיד + ווידג'ט + בדיקת עדכונים | כל שינוי כאן בונה APK חדש ב־GitHub Actions ומפרסם Release; האפליקציה מציעה להתקין |
| `apps-script/` | השרת: נתונים ב־Google Sheet, גישה ליומן | מדביקים קוד חדש ופורסים גרסה חדשה (שלב 4 למטה) |

## התקנה (פעם אחת)

### 1. השרת (Apps Script)
1. פותחים Google Sheet חדש בשם `מצפן משימות – נתונים`.
2. בתפריט **Extensions ← Apps Script**.
3. ב־⚙️ **Project Settings** מסמנים **Show "appsscript.json" manifest file in editor**.
4. מחליפים את תוכן `Code.gs` בקובץ `apps-script/Code.gs`, ואת `appsscript.json` בקובץ `apps-script/appsscript.json`. שומרים.
5. בוחרים את הפונקציה `setup` ולוחצים **Run**. מאשרים את ההרשאות (Sheets ו־Calendar).
6. **Deploy ← New deployment ← Web app**: Execute as **Me**, Who has access **Anyone**. מעתיקים את ה־URL (מסתיים ב־`/exec`).
7. חוזרים לגיליון, מרעננים, ובתפריט **מצפן ← הצג מפתח גישה** מעתיקים את המפתח.

### 2. האפליקציה
1. מורידים את `matzpen.apk` מה־[Release האחרון](../../releases/latest) ומתקינים (צריך לאשר "התקנה ממקור לא ידוע" לדפדפן).
2. בפתיחה הראשונה מדביקים את כתובת השרת ואת מפתח הגישה.
3. מוסיפים את הווידג'ט: לחיצה ארוכה על מסך הבית ← ווידג'טים ← **מצפן: מה עכשיו**.

### 3. העברת המשימות מ־Claude
1. במצפן שב־Claude: **הגדרות ← העתק גיבוי**.
2. באפליקציה: **הגדרות ← ייבוא מגיבוי**, מדביקים, **ייבא**.

### 4. עדכון השרת בעתיד
מדביקים את `Code.gs` החדש, ואז **Deploy ← Manage deployments ← ✏️ ← Version: New version ← Deploy**. הכתובת לא משתנה.

## פיתוח
- הממשק רץ גם בדפדפן: `https://yoswagner.github.io/matzpen-app/`
- `docs/shim.js` מחקה את ממשק הנתונים של Claude (`db`, `mcp`) מעל השרת, ולכן אותו `index.html` רץ גם כ־artifact ב־Claude.
- מפתח החתימה שמור מוצפן ב־`android/release.jks.enc`; הסיסמה נמצאת ב־Secret בשם `KEYSTORE_PASS`. בלי הסיסמה נבנית גרסת בדיקה בלבד ולא מתפרסם Release.
