# حساب دنگ — Expenses Calculator

برنامه وب فارسی برای محاسبه هزینه‌های اشتراکی (دنگ). ساخته‌شده با **Flask** و **SQLite**.

## امکانات
- گروه‌ها (سفر، همکاران، دوستان و ...)
- ثبت افراد
- ثبت هزینه با پرداخت‌کننده، تاریخ و سهیم‌ها (تقسیم مساوی، به تومان)
- حساب هر نفر: پرداختی، سهم، تسویه، مانده (بدهکار / بستانکار)
- پیشنهاد کمترین تعداد پرداخت برای تسویه و ثبت پرداخت‌ها
- داده مشترک بین همه کاربران (یک فایل SQLite روی سرور)

## اجرای محلی
```bash
pip install -r requirements.txt
python app.py        # http://localhost:5000
```
مسیر پایگاه داده با متغیر `DB_PATH` قابل تغییر است (پیش‌فرض `data.sqlite3` کنار برنامه).

## استقرار روی PythonAnywhere (رایگان، SQLite ماندگار)
1. در کنسول Bash: `git clone https://github.com/kamalianta/expenses-calculator.git`
2. `pip install --user flask`
3. Web → Add a new web app → Manual configuration (Python 3.x)
4. در فایل WSGI:
   ```python
   import sys
   sys.path.insert(0, '/home/<username>/expenses-calculator')
   from app import app as application
   ```
5. Static files: URL `/static/` → `/home/<username>/expenses-calculator/static`
6. Reload.

## ساختار
- `app.py` — API و پایگاه داده SQLite
- `templates/index.html` — رابط کاربری
- `static/` — CSS و JavaScript
