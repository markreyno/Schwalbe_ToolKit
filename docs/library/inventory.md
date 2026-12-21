# Inventory Management

Inventory Management tracks stock in four warehouse areas and keeps every change in one PostgreSQL database. The desktop tool and the inventory website both talk to that database, so a count started on a phone shows up on the desktop.

## Warehouse areas

- **WH1 BS** and **WH2 BS** are bulk-storage racks. A rack can hold several pallets, including more than one pallet of the same part number. Each pallet has its own quantity.
- **WH1 OS** and **WH2 OS** are open-stock shelves. Each part on a shelf has one loose quantity.

## Scan a location

1. Sign in, then open **Scan**.
2. Choose the area you are standing in.
3. Scan or type the shelf or rack barcode and press Enter.
4. If the barcode already exists, its record opens. If it does not, the system registers it in the area you selected.
5. Add pallet quantities on a rack, or a loose quantity on a shelf. Removing a loose quantity sets it to zero.

Scanning the same barcode again does not create a second location.

## Administrators

Administrators can import an AP+ Excel report, edit product records, and build count lists. Employees can scan locations and enter counts. They cannot import, approve, export, or manage accounts.

### Import from AP+

Use the first sheet of an `.xlsx` file. The first row is the header. A part-number column is required. These names are recognized:

- Part number: Part Number, Item Number, SKU, PN
- Description: Description, Item Description
- Family: Product Family, Family
- Type: Product Type, Type
- On hand: Quantity On Hand, On Hand, Qty

Part numbers use letters, numbers, spaces, and `. _ + -`. The import updates matching products and leaves products that are not in the file alone.

### Count lists

Create a list by typing part numbers, by filtering product family and product type, or both. Each line stores the part number, description, and expected quantity from the moment the list is created.

AP+ has no API that updates those list quantities. After the list exists, refresh unlocked SKUs from a new AP+ spreadsheet or by editing one expected quantity. A SKU that a counter locked because the scanned quantity matched stays at that confirmed expected quantity when the list is refreshed the next day.

Leave **Hide expected quantities** checked when the counting team should not see the AP+ quantity. Administrators still see expected quantities, the counted quantity, and the variance. A team can lock a SKU only when expected quantities are visible and the counted quantity matches. Administrators can lock a matching SKU from the list or the review screen.

Open the list when the team should start. Send it for review to stop new entries. Approve it only after every part has a count, including an explicit zero for parts that were not found. Export downloads a reconciled workbook with the summary and every count line.

Request a recount for the parts that need to be counted again. That clears their submitted quantities and reopens the list. The old lines stay in the audit history and in the export's count-line sheet, marked voided.

## Counting teams

1. Enter a team name and the two people counting.
2. Choose an open count list.
3. Scan a location. A new barcode is registered in the area you selected.
4. Enter each pallet or loose quantity you physically see, then submit.
5. Use **Not found** for a part that is not in the warehouse. Record that separately from a location count.
6. When expected quantities are visible, lock a SKU after the counted quantity matches. A later spreadsheet or manual update will not change that locked expected quantity. A new count for that SKU, or a recount, clears the lock.

The same pallet or shelf quantity cannot be submitted twice. A second device gets a clear message instead of a second count. If the network drops during a submit, the app retries that same submission once so a lost response cannot create a second quantity. Two devices can count different locations at the same time.

A blind list shows the counted quantity so the team can see progress, and it hides the expected quantity and the variance.

## Audit and accounts

Every location registration, stock change, product import, count submission, recount, and approval is stored with the person, the time, and the previous and new values. Open **Audit** to read that history. Times are shown in Pacific time.

Keep at least one active administrator. You cannot deactivate your own account or change your own role.

## Run the server

The desktop app does not store inventory on the PC. Point it at the shared server.

```powershell
pip install -r python/requirements.txt
$env:DATABASE_URL = "postgresql+psycopg://USER:PASSWORD@db-host:5432/schwalbe_inventory"
$env:INVENTORY_SECRET = "a-long-random-string"
$env:INVENTORY_ADMIN_PASSWORD = "change-this-password"
python python/run_inventory.py
```

On Linux or macOS, set the same variables with `export` and run `python python/run_inventory.py` from the repository root.

The first start creates the tables and the administrator account named `admin` unless `INVENTORY_ADMIN_USER` is set. Open the printed address in a browser for the website, or enter that address in the desktop tool.

`INVENTORY_DEV=1` fills in a development secret and the password `schwalbe-dev` when those values are omitted. Do not use development mode on the warehouse network.

`INVENTORY_HOST` defaults to `0.0.0.0` and `INVENTORY_PORT` defaults to `8080`.
