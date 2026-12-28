# Inventory Management

Inventory Management tracks stock in four warehouse areas and keeps every change in one PostgreSQL database. The desktop tool and the inventory website both talk to that database, so a count started on a phone shows up on the desktop.

## Desktop access

With the inventory service running under the same Windows profile on 127.0.0.1 port 8080, Inventory opens with administrator permissions. Everyone using this profile shares the Desktop administrator identity and its audit history. Keep the local key in `~/.schwalbe-toolkit/inventory.key` private. In the browser, sign in once to the website. Inventory uses your employee role.

## Warehouse areas

- **WH1 BS** and **WH2 BS** are bulk-storage racks. A rack can hold several pallets, including more than one pallet of the same part number. Each pallet has its own quantity.
- **WH1 OS** and **WH2 OS** are open-stock shelves. Each part on a shelf has one loose quantity.

## Administrators

Administrators can import an AP+ Excel report, edit product records, and build count lists. The inventory tabs require an administrator account.

### Add a product manually

Choose **Products → Add product**. Scan or type the single-unit and packaged-unit barcodes. Enter the product name, description, part number and pieces per package. A single always adds one piece. A box or bundle must contain at least two pieces.

### Update barcodes

Select a product in **Products**. Under **Update part**, scan or type the single-unit and packaged-unit codes and check the pieces per package. Choose **Save changes**. New scans use the updated codes and pack sizes. Saved scan history keeps its original quantities. A code registered to another product cannot be reassigned here.

### Import Zebra product labels

In **Products → Import products**, select an Excel .xlsx file. Format barcodes and part numbers as text to preserve leading zeros. Use one row per part with two distinct codes. Example with sample codes below.

| Part Number | Product Name | Description | Single Unit Barcode | Packaged Unit Barcode | Pieces per Package |
| --- | --- | --- | --- | --- | --- |
| DEMO-001 | MARATHON E-PLUS | HS498 50-622 | DEMO-001-S | DEMO-001-B | 10 |

Older files with Barcode, Product Name, Description, Part Number and Pieces are supported when the same part has both a single row (1 piece) and a package row (2 or more). Incomplete products are skipped.

### Import from AP+

Use the first sheet of an `.xlsx` file. The first row is the header. Stock-only imports require a part number and on-hand quantity. They update existing parts only. Add new products with both barcodes before updating their stock. These names are recognized:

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

Administrators can expand the scan count under **Counted** in **Lists** or **Review**. Choose **−** to remove a scan by any employee. Check the employee, location and quantity before confirming. Unlock locked parts first. Approved lists are read-only.

## Organize count lists

In **Lists**, choose **New folder** to create a count period such as **2026 count** or **March**. Select a folder before creating a list. Older lists and lists created under **All folders** start in **Unfiled**. To move one, select the list and use **Move to folder** under **AP+ quantities**. Employees see open lists grouped by folder.

Choose **Master list** to see each part number once for the selected folder. Select a part to inspect its source lists. **Refresh totals** includes the latest submitted counts. All statuses, including drafts, contribute their list-specific expected quantities. Variance stays pending until each contributing list has a count. **All folders** adds all periods together, so select one period when comparing a physical count with AP+.

## Count together across warehouses

Each team opens the same list. The website uses employee accounts. The HTTPS phone PWA opens directly and records scans under a separate identity for each phone browser profile. Split the work by area or bay. WH1 BS bay 1 and WH2 BS bay 1 are distinct locations. Their scans add to the same part total, and each counter edits their own scans. To prevent duplicate counts, only one employee can count a given part in the same area and bay. Confirm all teams have finished that part before locking it. Locking a part stops further scans of that part across all areas on this list.

## Count through a connection loss

Open the list while connected. Keep it open in the same browser or phone PWA. Scan a numeric bay and continue scanning listed parts or bundle labels. You can switch numeric bays and areas while disconnected. The device keeps up to 500 pending scans per employee and list, including bay changes. If storage is full, stop and reconnect. Rescan any entry marked as unsaved.

Open **Review scans** to check the pending locations and quantities. Shared totals and scan history reflect confirmed entries. Sync retries automatically every 10 seconds, or choose **Sync now**. If the page closes, reconnect and reopen the list in the same browser profile on the same device and site. On the website, use the original employee account. Do not clear site data.

Check rejected scans with your team before removing or retrying them. Wait for all devices to sync before editing, locking parts or sending the list for review.

## Scan a bay in the browser

1. Sign in as an employee and open **Inventory Management → Count lists**. Select an open list.
2. Choose **WH1 BS**, **WH1 OS**, **WH2 BS** or **WH2 OS**. Scan the bay number. Keyboard scanners can send Enter or Tab, or send a rapid burst of characters without a suffix. A new numeric bay (1–4 digits) is registered in the selected area if the code does not match a product.
3. Check the active bay above the product field. Scan the side barcode for a bundle or an individual tire. A plain part number adds one piece. Each scan is recorded under your employee account or phone identity on this list. Bulk scans are grouped by bay and part under **Bay scan**.
4. Wait for confirmation before leaving. Scan another bay number to switch automatically. Scan directly from the list without clicking a field. For a damaged label, click **Bay, part number or barcode**, type the code and press Enter. The same field recognizes both bays and products. Changing area or reopening the list also clears the active bay.

The **Counted** column shows pieces counted against expected pieces, such as **20/100**, or just the counted quantity for blind lists. Each scan appears under its part, newest first. Choose **Edit** on your own scan to change the number of singles or boxes. Enter the total number of packages represented by that one scan. For example, 20 boxes × 10 pieces adds 200 pieces to the count. Other scans stay unchanged. Choose **Save** to apply the correction.

For a duplicate or mistaken scan, choose **−** next to your saved entry. Check the part, bay and quantity before confirming. This removes all pieces represented by that entry. Use **Edit** for a partial correction. Wait for pending scans to sync and unlock the part first if needed.

### Confirm a matching count

When the full count for a part matches the visible expected quantity, choose **Lock SKU** in its row. Inventory records who confirmed the match and when. Later AP+ updates skip the locked part on that list, even if stock ships out. The lock prevents additional scans and edits on both the phone and browser. Choose **Unlock SKU** to remove your own lock while the list is open. The original match stays in the audit history. An administrator can unlock another person’s part or request a recount. For blind lists an administrator confirms the match.

## Audit and accounts

Every location registration, stock change, product import, count submission, recount, and approval is stored with the person, the time, and the previous and new values. Open **Audit** to read that history. Times are shown in Pacific time.

Use **Administration → Employees** to manage browser access. An administrator role grants inventory management access.

## Run the server

The desktop app does not store inventory on the PC. Point it at the shared server.

```powershell
pip install -r python/requirements.txt
$env:DATABASE_URL = "postgresql+psycopg://USER:PASSWORD@db-host:5432/schwalbe_inventory"
$env:INVENTORY_SECRET = "a-long-random-string"
python python/run_inventory.py
```

On Linux or macOS, set the same variables with `export` and run `python python/run_inventory.py` from the repository root.

Run the website and inventory services under the same host profile. Inventory listens on 127.0.0.1 port 8080. Open Inventory through the website tool hub. Keep both inventory key files in the host profile private.
