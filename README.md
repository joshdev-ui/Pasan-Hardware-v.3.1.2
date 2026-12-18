# Pasan Hardware POS

Point of sale and inventory program for Pasan Hardware, Tiptip District, Tagbilaran City, Bohol.
It runs as a Windows desktop program at the counter and keeps all data in one SQLite file on that computer.

Version 3.1.2

## Sign-in accounts

The program starts with two accounts. These details are written only here, not in the program.

| Username | Password | Role |
|---|---|---|
| `admin` | `admin123` | Admin |
| `cashier` | `cashier123` | Cashier |

Change both passwords after the first sign-in:
- your own password: click your name at the top right, **Change my password**
- any account: sign in as admin, **Settings**, **Users**, **Set password**

Add one account for each person at the counter (Settings, Users, Add user) so the activity log shows who did what.
Five wrong passwords in a row lock that username for 30 seconds.

## Admin and cashier access

Cashiers never see costs or profit. When a cashier needs something marked "approval", the program asks an admin to type their own username and password on the spot; the activity log records who approved it.

| | Admin | Cashier |
|---|---|---|
| **Overview** (today's sales, profit, cash on hand, receivables, reorder list) | Yes | No |
| **Register**: sell, scan, search, quick items, hold and recall | Yes | Yes |
| Change a price on a sale | Yes | Approval |
| Give a discount | Yes | Approval |
| Cash, GCash or bank payment | Yes | Yes |
| Charge to a customer's account, within the credit limit | Yes | Yes |
| Charge over the limit, or to a customer with no limit set | Yes | Approval |
| Cash in (adding money to the cash) | Yes | Yes |
| Cash out (taking money from the cash) | Yes | Approval |
| Print the shift reading, close the shift | Yes | Yes |
| **Sales**: receipts | All dates | Today only |
| Sales totals, profit, charts, top items, CSV export | Yes | No |
| Reprint a receipt | Yes | Yes |
| Void a sale | Yes | Approval |
| **Items**: prices and stock | View and edit | View only |
| Item cost, stock value at cost, profit margin | Yes | No |
| Edit stock, new items, CSV import and export, hidden items | Yes | No |
| **Receiving** (deliveries and supplier costs) | Yes | No |
| **Customers**: list, balances, ledger, statement | Yes | Yes |
| Add a customer, edit name, phone and address | Yes | Yes |
| Receive a payment on an account | Yes | Yes |
| Set a credit limit | Yes | No |
| Remove a customer | Yes | No |
| Total owed by all customers | Yes | No |
| **Staff**: attendance, payroll, payslips | Yes | Yes |
| Add an employee, edit name and position | Yes | Yes |
| Set or change a daily rate | Yes | Approval |
| **Activity** log | Yes | No |
| **Settings**: store, printer, users, backups, import | Yes | No |
| Change own password | Yes | Yes |

## Running it on Windows

1. Install Node.js 22 LTS or newer from nodejs.org.
2. Open PowerShell in this folder (the one with `package.json`) and run:

   ```
   npm.cmd install
   npm.cmd start
   ```

3. To make an installer for the counter computer:

   ```
   npm.cmd run dist
   ```

   The installer is `dist\Pasan Hardware POS Setup 3.1.2.exe`. Copy only that file to the counter computer.
   It is not code-signed, so Windows shows "Windows protected your PC" the first time: choose **More info**, then **Run anyway**.
   Installing version 3 replaces an installed version 2.

## If the program does not open

- **It is already open.** Only one copy runs at a time; opening it again brings the open window to the front. If no window shows, press Ctrl+Shift+Esc and end every task named **Pasan Hardware POS** or **Electron**, then open it again.
- **Windows blocked it.** The program is not code-signed. On the "Windows protected your PC" screen choose More info, Run anyway. If Windows Security shows a message from **Smart App Control**, Windows does not allow unsigned programs on that computer; run it with `npm.cmd start` instead, or have the program code-signed.
- **It opens but shows an error.** The message and the details are also written to `%APPDATA%\PasanPOS\pasan.log`. Send that file when asking for help.

## First start

1. Sign in as `admin`.
2. The 78 items the store carries (cement, hollow blocks, sand and gravel, coco lumber, amakan, plywood, steel, nails, roofing, plumbing, electrical, paint, tools) are already in **Items** with typical Bohol prices and **zero stock**.
3. Enter the stock (next section).
4. Settings, **Store**: check the address, add the phone number and TIN.
5. Settings, **Receipt and printer**: choose the receipt printer and paper width, then print a test receipt.
6. Change the two passwords and add accounts for the staff.

The Register does not sell an item with zero stock. To allow it anyway (for example while deliveries are still being recorded), tick Settings, Display, "Allow selling more than the recorded stock".

## Entering stock

**Many items at once.** Items, **Edit stock**. The In stock column turns into boxes. Type the count for each item; Enter goes to the next box, and each changed box shows the old number under it. Press **Save stock**. Search or pick a category first to count one shelf at a time.

**One item.** Click the item, change **In stock**, choose the reason (stock count, delivery not recorded, damaged, lost, used by the store, returned to supplier, correction) and save.

**Deliveries.** Receiving adds the delivered quantity to stock and updates the item cost.

Every change is kept in the item's **Stock history** tab with the date, the reason and who made it.

## What each screen does

| Screen | Used for |
|---|---|
| Overview | Today's sales, cash on hand, who owes money, items to reorder |
| Register | Selling: barcode scan or search, quick-item buttons, quantities in kilos or meters, discounts, hold and recall, cash, GCash, bank transfer or charge to account, receipt, cash in and out, closing the shift |
| Sales | Receipts by date, totals and profit, sales by day, hour or weekday, top items, reprint, void, CSV export |
| Items | Prices, costs, stock, reorder levels, stock history, CSV import and export |
| Receiving | Deliveries from suppliers |
| Customers | Charge accounts (utang): balance, oldest unpaid, ledger, payments with receipt, statement of account |
| Staff | Attendance, payroll for any period, payslips, employees |
| Activity | Every sign-in, sale, void, price and stock change, delivery and setting change |
| Settings | Store details, receipt printer, users and passwords, theme, work hours, backups, import from the old system |

## Counter hardware

**Receipt printer (58 mm or 80 mm thermal).** Install the printer's Windows driver first. In Settings, Receipt and printer, pick it and set the paper width. Receipts then print without a dialog after each sale. If no printer is chosen, the Print receipt button opens the Windows print dialog.

**Barcode scanner.** Any USB scanner in keyboard mode works, as long as it sends Enter after each code. Scan while the cursor is in the Register search box. To give an item a barcode, open it in Items, click the Barcode field and scan.

**Tablet.** The program runs on a Windows tablet (or a Windows touchscreen PC). The Register and the payment screen have large buttons and a number pad, and Windows shows its on-screen keyboard for the sign-in fields. It does not run on Android tablets or iPads. There is no cash drawer function; the cash is kept however the store likes, and the program keeps the count.

## Daily use

1. Sign in and sell. There is no starting cash to enter: a shift starts by itself with the first sale, payment or cash movement of the day.
2. Sell from the Register:

   | Key | Action |
   |---|---|
   | F2 | Go to the search box |
   | F3 | Choose the customer |
   | F4 | Discount |
   | F6 / F7 | Hold the sale / recall a held sale |
   | F9, or Enter on an empty search box | Pay |
   | Num + / Num − | Change the quantity of the selected line |
   | Del | Remove the selected line |
   | `5*` before a code | Adds 5 of that item (`2.5*NAI-002` adds 2.5 kg) |
   | Ctrl+L | Switch user |
   | F11 | Full screen |

3. Charge sales go on the customer's account. Payments on accounts are taken in Customers, Receive payment.
4. Money taken out for expenses (tricycle fare, small purchases): Register, Cash in / out. Cash out needs an admin's approval when a cashier does it.
5. At closing: Register, Shift, Close shift. Count the cash taken during the shift and enter it; the program shows over or short and prints the summary. The next sale starts a new shift.

## Data and backups

All data is in one file:

```
%APPDATA%\PasanPOS\pasan.db
```

The program saves after every sale and change, writing to a temporary file first so a power cut cannot leave a half-written database. The first time it opens each day it copies the database into the `backups` folder next to it and keeps the last 30 days. Settings, Data and backup can open that folder, save a copy anywhere (USB drive) and restore from a copy. Copy the database to a USB drive or another computer at least once a week.

Money is stored in centavos: 27500 means ₱275.00.

**Version 2 data.** Version 2 kept its data in `%APPDATA%\Pasan Hardware POS`. Version 3 does not use that folder; delete it once you no longer need it. A version 2 database restored into version 3 keeps its records; its `admin` and `cashier` accounts get the starting passwords above, and other accounts need a new password from an admin.

## Moving records from the old version (the HTML pages)

The old version did not save its records in its files. Everything was kept inside the web browser it was opened in, on that computer.

1. Copy `app/tools/export-old-data.html` into the old system's folder, next to `home.html` (or: Settings, Data and backup, Import from old system, Save the export page).
2. Open it on the same computer, in the same browser, and the same way you opened the old system. It shows how many items, customers and how much utang it found.
3. Press **Save pasan-old-data.json**.
4. In this program: Settings, Data and backup, **Import from old system**, choose the file. It offers to remove the unused 78-item list first so nothing is listed twice.

| Old record | Becomes |
|---|---|
| Items (code, name, category, quantity, price, low-stock level) | Items with the same code and stock. Units are read from names like "(kg)" or "(m)". Cost comes from the latest purchase. |
| Customers | Customers. A name that already exists is not added twice. |
| Sales | Receipts. Credit sales become charges on the customer's account. |
| Utang payments | Payments on the account, so each balance matches the old Credit page. The import checks this. |
| Purchases (stock in) | Delivery history, not added to stock again (the old version did not add them either). |
| Employees, attendance, payrolls, activity log | The same in Staff and Activity. |
| User accounts | Accounts with the same username and the same password. |

## How the project is laid out

```
electron/main.js      Desktop window, database file, backups, log file, printing
electron/preload.js   The only functions the screens can call on the desktop side
app/index.html        Entry page
app/css/app.css       All styling, light and dark theme
app/js/db.js          SQLite (sql.js) setup, tables, saving
app/js/store.js       Accounts and passwords, stock, shifts, sales, voids, customer accounts
app/js/print.js       Receipts, shift summary, statements
app/js/seed.js        Starting accounts, the 78-item list, sample data for the browser preview
app/js/importer.js    Turns exported old-version records into new records
app/js/views/*.js     One file per screen
app/tools/            export-old-data.html
app/img/              Logo, app mark, storefront photos
app/vendor/           sql.js (SQLite compiled to WebAssembly)
build/                Windows icon and the helper that copies sql.js
```

`npm.cmd run preview` opens the screens in a web browser at http://localhost:5173 with sample sales, customers and staff, for looking around without touching the store's data. It cannot print silently.

## Technology

- **Electron 45** for the Windows program: silent receipt printing, a data folder, an installer through electron-builder.
- **SQLite through sql.js** for the data: one file, real transactions, readable by standard tools (for example DB Browser for SQLite), no database server.
- **Plain HTML, CSS and JavaScript modules** for the screens, with no framework or build step.
- Passwords are stored as salted PBKDF2-SHA256 hashes, never as plain text.

## Notes

- The storefront photos `app/img/storefront.jpg` and `storefront-sign.jpg` are Google Street View images of the store. Google owns that imagery. Before giving the program to anyone else, replace both with your own photos of the store, keeping the file names.
- Receipts carry the footer text set in Settings. If the store needs to issue BIR invoices from this computer, the POS has to be registered with the BIR first. Ask your accountant what the receipt must say.
