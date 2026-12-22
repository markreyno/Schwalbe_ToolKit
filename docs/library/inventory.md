# Inventory Management

Inventory Management tracks stock in four warehouse areas and keeps every change in one PostgreSQL database. The desktop tool and the inventory website both talk to that database, so a count started on a phone shows up on the desktop.

## Desktop access

With the inventory service running under the same Windows profile on 127.0.0.1 port 8080, Inventory opens with administrator permissions. Everyone using this profile shares the Desktop administrator identity and its audit history. Keep the local key in `~/.schwalbe-toolkit/inventory.key` private. Website Administration has a separate login.

## Warehouse areas

- **WH1 BS** and **WH2 BS** are bulk-storage racks. A rack can hold several pallets, including more than one pallet of the same part number. Each pallet has its own quantity.
- **WH1 OS** and **WH2 OS** are open-stock shelves. Each part on a shelf has one loose quantity.

## Administrators

Administrators can import an AP+ Excel report, edit product records, and build count lists. The inventory tabs require an administrator account.

### Add a product manually

Choose **Products → Add product**. Scan or type the barcode, then enter Product name, Description, Part number and Pieces. Pieces defaults to 1. For a bundle use the number of tires inside. Add another barcode with the same part number for a different pack size. This preserves the AP+ quantity.

### Import Zebra product labels

In **Products → Import products**, select an Excel .xlsx file. Use one row per side barcode. Format Barcode and Part Number as text to keep leading zeros and suffixes.

| Barcode | Product Name | Description | Part Number | Pieces |
| --- | --- | --- | --- | --- |
| 4026495895682 | MARATHON E-PLUS | HS498, B/B+RT, Perf, Smart, DualGuard, TwinSkin, ADD, 50-622, 28x2.00 | 11159055.01 | 10 |

Add a second row using the barcode from the single tire, the same part number and **1** piece. Pieces is the number added per scan. Import AP+ on-hand quantities separately.

### Import from AP+

Use the first sheet of an `.xlsx` file. The first row is the header. A part-number column is required. These names are recognized:

- Part number: Part Number, Item Number, SKU, PN
- Description: Description, Item Description
- Product name: Product Name
- On hand: Quantity On Hand, On Hand, Qty

Part numbers use letters, numbers, spaces, and `. _ + -`. The import updates matching products and leaves products that are not in the file alone.

### Count lists

Create a list by searching for part numbers, product names or descriptions and selecting products. Each line stores the part number, description, and expected quantity from the moment the list is created.

AP+ has no API that updates those list quantities. After the list exists, refresh unlocked SKUs from a new AP+ spreadsheet or by editing one expected quantity. A SKU that a counter locked because the scanned quantity matched stays at that confirmed expected quantity when the list is refreshed the next day.

Leave **Hide expected quantities** checked when the counting team should not see the AP+ quantity. Administrators still see expected quantities, the counted quantity, and the variance. A team can lock a SKU only when expected quantities are visible and the counted quantity matches. Administrators can lock a matching SKU from the list or the review screen.

Open the list when the team should start. Send it for review to stop new entries. Approve it only after every part has a count, including an explicit zero for parts that were not found. Export downloads a reconciled workbook with the summary and every count line.

Request a recount for the parts that need to be counted again. That clears their submitted quantities and reopens the list. The old lines stay in the audit history and in the export's count-line sheet, marked voided.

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
